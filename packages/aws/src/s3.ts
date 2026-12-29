import { Readable } from 'node:stream'
import {
  GetObjectCommand,
  type ListObjectsV2CommandOutput,
  NoSuchKey,
  NotFound,
  S3,
  type S3ClientConfig,
  S3ServiceException,
} from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { SECOND, aggregateErrors, chunkArray } from '@atproto/common-web'
import { randomStr } from '@atproto/crypto'
import {
  BlobNotFoundError,
  type BlobStore,
  type BlobStoreCreator,
  type Cid,
} from '@atproto/repo'

// The bucket refused to list its objects
class ListingDeniedError extends Error {}

export type S3Config = {
  bucket: string
  /**
   * The maximum time any single HTTP request to S3 can remain idle (socket
   * idle timeout), in milliseconds. This acts as a stall detector: a stalled
   * or dead connection is reaped after this delay and the request is retried
   * by the SDK. It should be kept short, independently of
   * {@link S3Config.uploadTimeoutMs}, because blob bytes are buffered in
   * memory before each S3 request is dispatched (uploads to S3 are never
   * client-paced).
   *
   * @note Do not set this below 6 seconds. For values >= 6s, the SDK's socket
   * idle timeout is only armed if the response headers take more than 3s to
   * arrive, so blob *downloads* streamed to slow (client-paced) consumers are
   * unaffected. Below 6s, the timeout is armed immediately and stays armed
   * while the response body is streamed, causing slow-but-legitimate
   * downloads to be reaped mid-transfer (see "downloads" tests in
   * s3.test.ts).
   *
   * @note Maintenance context: the 6s threshold and 3s deferral are
   * *undocumented internals* of `@smithy/node-http-handler` (the AWS SDK's
   * node request handler; see `setSocketTimeout` in its `set-socket-timeout`
   * module, `DEFER_EVENT_LISTENER_TIME`). They are not part of any public API
   * contract and could change in a future SDK release. The "downloads" tests
   * in s3.test.ts characterize this behavior and will fail if it drifts — if
   * they break after a dependency bump, re-read the handler source and
   * re-evaluate the 6s floor below.
   *
   * Defaults to `min(uploadTimeoutMs, 15_000)`, clamped to a minimum of
   * `6_000`.
   */
  requestTimeoutMs?: number
  /**
   * The maximum time establishing a connection to S3 can take, in
   * milliseconds.
   *
   * Defaults to 5_000.
   */
  connectionTimeoutMs?: number
  /**
   * The maximum total time a blob upload can take, in milliseconds. Since
   * uploaded bytes are streamed from the client, this timeout should be large
   * enough to accommodate slow clients uploading large blobs.
   */
  uploadTimeoutMs?: number
  /**
   * The maximum number of concurrent connections to S3 per client. Blob
   * downloads are streamed at the pace of the downstream consumer, so a finite
   * cap lets slow consumers hold every connection and queue all other blob
   * reads and writes behind them.
   *
   * Defaults to `Infinity`.
   */
  maxSockets?: number
  /**
   * Whether {@link S3BlobStore.getDownloadUrl} issues presigned download URLs.
   * Only enable this when clients can reach the S3 endpoint. Otherwise,
   * downloads are streamed through the caller.
   *
   * Defaults to `false`.
   */
  presignedDownloads?: boolean
} & Omit<S3ClientConfig, 'apiVersion' | 'requestHandler'>

const DEFAULT_UPLOAD_TIMEOUT_MS = 10 * SECOND

/**
 * A non-empty HTTP field value of printable ASCII characters, without control
 * characters or surrounding whitespace.
 *
 * @see {@link https://www.rfc-editor.org/rfc/rfc9110#section-5.5}
 */
const FIELD_VALUE = /^[\x21-\x7e](?:[\t\x20-\x7e]*[\x21-\x7e])?$/

function createS3Client(cfg: S3Config): S3 {
  const {
    bucket,
    uploadTimeoutMs = DEFAULT_UPLOAD_TIMEOUT_MS,
    // @NOTE The request timeout acts as a stall detector (socket idle
    // timeout) and should stay short even when uploadTimeoutMs is large,
    // so that stalled S3 connections are reaped and retried quickly. The 6s
    // floor keeps the idle timeout from applying to streamed (client-paced)
    // blob downloads (see S3Config.requestTimeoutMs).
    requestTimeoutMs = Math.max(
      Math.min(uploadTimeoutMs, 15 * SECOND),
      6 * SECOND,
    ),
    connectionTimeoutMs = 5 * SECOND,
    maxSockets = Infinity,
    presignedDownloads,
    ...rest
  } = cfg
  return new S3({
    ...rest,
    apiVersion: '2006-03-01',
    // Ensures that all requests timeout under "requestTimeoutMs".
    //
    // @NOTE This will also apply to the upload of each individual blob
    // chunk when using Upload from @aws-sdk/lib-storage. This is fine
    // because chunks are buffered in memory before being sent, meaning that
    // requests to S3 are not client-paced.
    requestHandler: {
      requestTimeout: requestTimeoutMs,
      connectionTimeout: connectionTimeoutMs,
      httpAgent: { maxSockets },
      httpsAgent: { maxSockets },
    },
  })
}

export class S3BlobStore implements BlobStore {
  private readonly clientOwned: boolean
  private readonly client: S3
  private readonly bucket: string
  private readonly uploadTimeoutMs: number
  private readonly presignedDownloads: boolean

  /**
   * @param client Shared by every store returned from
   * {@link S3BlobStore.creator}, so that they reuse one connection pool.
   * Defaults to a new client built from `cfg`.
   */
  constructor(
    public did: string,
    cfg: S3Config,
    client?: S3,
  ) {
    this.bucket = cfg.bucket
    this.uploadTimeoutMs = cfg.uploadTimeoutMs ?? DEFAULT_UPLOAD_TIMEOUT_MS
    this.presignedDownloads = cfg.presignedDownloads ?? false
    this.client = client ?? createS3Client(cfg)
    this.clientOwned = client === undefined
  }

  static creator(cfg: S3Config): BlobStoreCreator {
    // @NOTE A store is created for every actor store access. A client per
    // store would open a fresh TLS connection to S3 for every blob request and
    // leave it idle in an unreachable pool, exhausting ephemeral ports under
    // load.
    const client = createS3Client(cfg)
    const creator = (did: string): BlobStore => {
      return new S3BlobStore(did, cfg, client)
    }
    // The S3BlobStore instances won't own the client, the BlobStoreCreator
    // does. In order to properly clean up the client, we attach an async
    // dispose method to the creator itself.
    Object.defineProperty(creator, Symbol.asyncDispose, {
      value: async () => client.destroy(),
    })
    return creator as BlobStoreCreator
  }

  private genKey() {
    return randomStr(32, 'base32')
  }

  private getTmpPath(key: string): string {
    return `tmp/${this.did}/${key}`
  }

  private getStoredPath(cid: Cid): string {
    return `blocks/${this.did}/${cid.toString()}`
  }

  private getQuarantinedPath(cid: Cid): string {
    return `quarantine/${this.did}/${cid.toString()}`
  }

  private async uploadBytes(
    path: string,
    bytes: Uint8Array | Iterable<Uint8Array> | AsyncIterable<Uint8Array>,
  ) {
    // @NOTE we use Upload rather than client.putObject because stream length is
    // not known in advance. See also aws/aws-sdk-js-v3#2348.
    //
    // See also https://github.com/aws/aws-sdk-js-v3/issues/6426, wherein Upload
    // may hang the s3 connection under certain circumstances. We don't have a
    // good way to avoid this, so we use timeouts defensively on all s3
    // requests.

    const abortSignal = AbortSignal.timeout(this.uploadTimeoutMs)
    const abortController = new AbortController()
    abortSignal.addEventListener('abort', () => abortController.abort())

    const body =
      ArrayBuffer.isView(bytes) || bytes instanceof Readable
        ? bytes
        : Readable.from(bytes)
    const upload = new Upload({
      client: this.client,
      params: {
        Bucket: this.bucket,
        Body: body,
        Key: path,
      },
      abortController,
    })

    try {
      await upload.done()
    } catch (err) {
      // Translate aws-sdk's abort error (total upload timeout) and timeout
      // errors (stalled connections, after the SDK exhausted its retries) to
      // something more specific
      if (
        err instanceof Error &&
        (err.name === 'AbortError' || err.name === 'TimeoutError')
      ) {
        throw new Error('Blob upload timed out', { cause: err })
      }

      throw err
    } finally {
      if (body instanceof Readable) {
        body.destroy()
      }
    }
  }

  async putTemp(
    bytes: Uint8Array | Iterable<Uint8Array> | AsyncIterable<Uint8Array>,
  ): Promise<string> {
    const key = this.genKey()
    await this.uploadBytes(this.getTmpPath(key), bytes)
    return key
  }

  async makePermanent(key: string, cid: Cid): Promise<void> {
    try {
      // @NOTE we normally call this method when we know the file is temporary.
      // Because of this, we optimistically move the file, allowing to make
      // fewer network requests in the happy path.
      await this.move({
        from: this.getTmpPath(key),
        to: this.getStoredPath(cid),
      })
    } catch (err) {
      // If the optimistic move failed because the temp file was not found,
      // check if the permanent file already exists. If it does, we can assume
      // that another process made the file permanent concurrently, and we can
      // no-op.
      if (err instanceof BlobNotFoundError) {
        // Blob was not found from temp storage...
        const alreadyHas = await this.hasStored(cid)
        // already saved, so we no-op
        if (alreadyHas) return
      }

      throw err
    }
  }

  async putPermanent(
    cid: Cid,
    bytes: Uint8Array | Iterable<Uint8Array> | AsyncIterable<Uint8Array>,
  ): Promise<void> {
    await this.uploadBytes(this.getStoredPath(cid), bytes)
  }

  async quarantine(cid: Cid): Promise<void> {
    await this.move({
      from: this.getStoredPath(cid),
      to: this.getQuarantinedPath(cid),
    })
  }

  async unquarantine(cid: Cid): Promise<void> {
    await this.move({
      from: this.getQuarantinedPath(cid),
      to: this.getStoredPath(cid),
    })
  }

  private async getObject(cid: Cid) {
    const res = await this.client.getObject({
      Bucket: this.bucket,
      Key: this.getStoredPath(cid),
    })
    if (res.Body) {
      // @NOTE On Node.js, the Body returned by getObject is a Readable stream
      // (or an IncomingMessage, which extends Readable).
      return res.Body as typeof res.Body & Readable
    } else {
      throw new BlobNotFoundError()
    }
  }

  async getBytes(cid: Cid): Promise<Uint8Array> {
    const res = await this.getObject(cid)
    return res.transformToByteArray()
  }

  async getStream(cid: Cid): Promise<AsyncIterable<Uint8Array>> {
    return this.getObject(cid)
  }

  /**
   * Creates a one-minute presigned GET URL with attachment response headers.
   * Resolves `undefined`, without contacting S3, when
   * {@link S3Config.presignedDownloads} is disabled.
   */
  async getDownloadUrl(
    cid: Cid,
    mimeType: string,
  ): Promise<string | undefined> {
    if (!this.presignedDownloads) return undefined
    const params = { Bucket: this.bucket, Key: this.getStoredPath(cid) }
    try {
      await this.client.headObject(params)
    } catch (cause) {
      if (cause instanceof NotFound || cause instanceof NoSuchKey) {
        throw new BlobNotFoundError(undefined, { cause })
      }
      throw cause
    }
    const command = new GetObjectCommand({
      ...params,
      // @NOTE The S3 provider returns this as the Content-Type header, so it
      // must be a valid field value.
      ResponseContentType: FIELD_VALUE.test(mimeType)
        ? mimeType
        : 'application/octet-stream',
      ResponseContentDisposition: `attachment; filename="${cid}"`,
      // @NOTE The URL changes on every request, so a freshness lifetime would be
      // pointless. Unlike "no-store", "private" lets clients store the blob,
      // while keeping it out of shared caches (e.g. a CDN in front of the
      // AppView, which forwards this header).
      ResponseCacheControl: 'private',
    })
    // @NOTE Optional checksum parameters can reduce S3-provider compatibility,
    // and these serve no purpose: the PDS does not consume the download to
    // validate its checksum, and a GET has no body to check. In the build
    // step, the SDK sets "x-amz-checksum-mode" and, unless an
    // "x-amz-checksum-*" header is already present, a CRC32 of the empty body
    // ("x-amz-checksum-crc32"). The presigner hoists both into the URL. Low
    // priority removes them after the SDK has added them.
    command.middlewareStack.add(
      (next) => async (args) => {
        const request = args.request as { headers: Record<string, string> }
        for (const name of Object.keys(request.headers)) {
          if (name.toLowerCase().startsWith('x-amz-checksum-')) {
            delete request.headers[name]
          }
        }
        return next(args)
      },
      { step: 'build', priority: 'low', name: 'omitDownloadChecksums' },
    )
    return getSignedUrl(this.client, command, { expiresIn: 60 })
  }

  async delete(cid: Cid): Promise<void> {
    await this.deleteKey(this.getStoredPath(cid))
  }

  async deleteMany(cids: Cid[]): Promise<void> {
    const errors: unknown[] = []
    for (const chunk of chunkArray(cids, 500)) {
      try {
        const keys = chunk.map((cid) => this.getStoredPath(cid))
        await this.deleteManyKeys(keys)
      } catch (err) {
        errors.push(err)
      }
    }
    if (errors.length) throw aggregateErrors(errors)
  }

  // Deletes current objects only, like every delete here: in a bucket with
  // versioning, noncurrent versions are left to the bucket's lifecycle rules.
  // It deletes every object under the DID's prefixes, so a bucket must not be
  // shared by PDSes that may both hold the same DID. It lists them, which
  // needs s3:ListBucket on the bucket. A failure doesn't stop it: it deletes
  // all it can, then throws what failed. An abort stops it, and so does a
  // listing the bucket refuses, which only granting the permission fixes.
  async deleteAll(options?: { signal?: AbortSignal }): Promise<void> {
    const signal = options?.signal
    const errors: unknown[] = []
    // The trailing slash keeps a DID from matching another that it prefixes
    for (const prefix of ['blocks', 'tmp', 'quarantine']) {
      try {
        await this.deletePrefix(`${prefix}/${this.did}/`, signal)
      } catch (err) {
        signal?.throwIfAborted()
        errors.push(err)
        if (err instanceof ListingDeniedError) break
      }
    }
    if (errors.length) {
      throw aggregateErrors(
        errors,
        `Failed to delete blobs for DID ${this.did}`,
      )
    }
  }

  // Goes on past a batch it fails to delete, then throws what failed. A
  // listing that fails ends it, since the next page can't be found without it.
  private async deletePrefix(
    prefix: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const errors: unknown[] = []
    let ContinuationToken: string | undefined
    do {
      signal?.throwIfAborted()
      let page: ListObjectsV2CommandOutput
      try {
        page = await this.client.listObjectsV2(
          { Bucket: this.bucket, Prefix: prefix, ContinuationToken },
          { abortSignal: signal },
        )
      } catch (err) {
        signal?.throwIfAborted()
        if (err instanceof S3ServiceException && err.name === 'AccessDenied') {
          throw new ListingDeniedError(
            `Listing bucket ${this.bucket} was denied: deleting an account's blobs needs s3:ListBucket on it`,
            { cause: err },
          )
        }
        errors.push(err)
        break
      }
      const keys = page.Contents?.flatMap(({ Key }) => (Key ? [Key] : []))
      if (keys?.length) {
        try {
          // A 200 can still report keys it failed to delete
          const { Errors } = await this.client.deleteObjects(
            {
              Bucket: this.bucket,
              Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
            },
            { abortSignal: signal },
          )
          if (Errors?.length) {
            const [first] = Errors
            errors.push(
              new Error(
                `Failed to delete ${Errors.length} of ${keys.length} objects under ${prefix} (${first.Code}: ${first.Message})`,
              ),
            )
          }
        } catch (err) {
          signal?.throwIfAborted()
          errors.push(err)
        }
      }
      ContinuationToken = page.IsTruncated
        ? page.NextContinuationToken
        : undefined
    } while (ContinuationToken)
    if (errors.length) {
      throw aggregateErrors(errors, `Failed to delete prefix ${prefix}`)
    }
  }

  async hasStored(cid: Cid): Promise<boolean> {
    return this.hasKey(this.getStoredPath(cid))
  }

  async hasTemp(key: string): Promise<boolean> {
    return this.hasKey(this.getTmpPath(key))
  }

  private async hasKey(key: string) {
    try {
      const res = await this.client.headObject({
        Bucket: this.bucket,
        Key: key,
      })
      return res.$metadata.httpStatusCode === 200
    } catch (err) {
      return false
    }
  }

  private async deleteKey(key: string) {
    await this.client.deleteObject({
      Bucket: this.bucket,
      Key: key,
    })
  }

  private async deleteManyKeys(keys: string[]) {
    await this.client.deleteObjects({
      Bucket: this.bucket,
      Delete: {
        Objects: keys.map((k) => ({ Key: k })),
      },
    })
  }

  private async move(keys: { from: string; to: string }) {
    try {
      await this.client.copyObject({
        Bucket: this.bucket,
        CopySource: `${this.bucket}/${keys.from}`,
        Key: keys.to,
      })
    } catch (cause) {
      if (cause instanceof NoSuchKey) {
        // Already deleted, possibly by a concurrently running process
        throw new BlobNotFoundError(undefined, { cause })
      }

      throw cause
    }

    try {
      await this.client.deleteObject({
        Bucket: this.bucket,
        Key: keys.from,
      })
    } catch (err) {
      if (err instanceof NoSuchKey) {
        // Already deleted, possibly by a concurrently running process
        return
      }

      throw err
    }
  }

  /**
   * Destroy underlying resources, like sockets. It's usually not necessary to
   * do this. However in Node.js, it's best to explicitly shut down the client's
   * agent when it is no longer needed. Otherwise, sockets might stay open for
   * quite a long time before the server terminates them.
   */
  async [Symbol.asyncDispose]() {
    if (this.clientOwned) this.client.destroy()
  }
}

export default S3BlobStore
