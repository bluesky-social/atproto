import { once } from 'node:events'
import http from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { S3, S3ServiceException } from '@aws-sdk/client-s3'
import { assert, describe, expect, test, vi } from 'vitest'
import { parseCid } from '@atproto/lex-data'
import { BlobNotFoundError } from '@atproto/repo'
import { S3BlobStore } from './s3.js'

const testCid = parseCid(
  'bafyreidfayvfuwqa7qlnopdjiqrxzs6blmoeu4rujcjtnci5beludirz2a',
)

type RequestHandler = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
) => void

/**
 * A minimal fake S3 endpoint whose behavior can be swapped per test. Override
 * {@link FakeS3Server.handler} via `vi.spyOn(server, 'handler')` to control how
 * each incoming request is handled.
 */
class FakeS3Server implements AsyncDisposable {
  server: http.Server
  connectionCount = 0
  private sockets = new Set<Socket>()

  constructor() {
    this.server = http.createServer((req, res) => {
      this.handler(req, res)
    })
    this.server.on('connection', (socket) => {
      this.connectionCount++
      this.sockets.add(socket)
      socket.on('close', () => this.sockets.delete(socket))
    })
  }

  /** Default handler; override per-test via `vi.spyOn(server, 'handler')`. */
  handler(req: http.IncomingMessage, res: http.ServerResponse): void {
    res.writeHead(501).end()
  }

  async listen(): Promise<void> {
    this.server.listen(0, '127.0.0.1')
    await once(this.server, 'listening')
  }

  get endpoint(): string {
    const { port } = this.server.address() as AddressInfo
    return `http://127.0.0.1:${port}`
  }

  /** Number of currently-open connections (keep-alive sockets included). */
  get openConnections(): number {
    return this.sockets.size
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy()
    await this.server[Symbol.asyncDispose]()
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close()
  }
}

/** Polls `predicate` until it holds, or throws once `timeoutMs` elapses. */
const waitFor = async (
  predicate: () => boolean,
  timeoutMs = 5_000,
): Promise<void> => {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for condition')
    }
    await sleep(10)
  }
}

/** Consumes the request body, then never responds (stalled connection). */
const stallHandler: RequestHandler = (req) => {
  req.resume()
}

/** Consumes the request body, then responds with an S3-ish 200. */
const okHandler: RequestHandler = (req, res) => {
  req.on('data', () => {})
  req.on('end', () => {
    res.writeHead(200, { etag: '"d41d8cd98f00b204e9800998ecf8427e"' })
    res.end()
  })
}

type StoreOptions = {
  uploadTimeoutMs?: number
  requestTimeoutMs?: number
  maxAttempts?: number
  presignedDownloads?: boolean
}

const it = test
  .extend('server', async ({}, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()
    const server = stack.use(new FakeS3Server())
    await server.listen()
    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return server
  })
  .extend('createConfig', ({ server }) => (cfg: StoreOptions) => ({
    bucket: 'test-bucket',
    region: 'us-east-1',
    endpoint: server.endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId: 'key', secretAccessKey: 'secret' },
    // @NOTE Explicit, to override ~/.aws/config and AWS_* variables: the SDK
    // refuses a dual-stack or FIPS endpoint combined with a custom endpoint
    useDualstackEndpoint: false,
    useFipsEndpoint: false,
    ...cfg,
  }))
  .extend('createBlobStore', ({ createConfig }) => (cfg: StoreOptions) => {
    return new S3BlobStore('did:example:alice', createConfig(cfg))
  })

describe(S3BlobStore, () => {
  describe('presigned downloads', () => {
    it.for([
      {
        name: 'AWS S3',
        region: 'us-east-1',
        endpoint: undefined,
        forcePathStyle: false,
        host: 'test-bucket.s3.us-east-1.amazonaws.com',
        prefix: '',
      },
      {
        name: 'Cloudflare R2',
        region: 'auto',
        endpoint: 'https://account.r2.cloudflarestorage.com',
        forcePathStyle: false,
        host: 'test-bucket.account.r2.cloudflarestorage.com',
        prefix: '',
      },
      {
        name: 'S3-compatible path-style endpoint',
        region: 'auto',
        endpoint: 'https://objects.example.com',
        forcePathStyle: true,
        host: 'objects.example.com',
        prefix: '/test-bucket',
      },
    ])(
      '$name',
      async (
        { region, endpoint, forcePathStyle, host, prefix },
        { server, createConfig },
      ) => {
        using head = vi
          .spyOn(S3.prototype, 'headObject')
          .mockImplementation(async () => ({
            $metadata: { httpStatusCode: 200 },
          }))
        await using store = new S3BlobStore('did:example:alice', {
          ...createConfig({ presignedDownloads: true }),
          region,
          endpoint,
          forcePathStyle,
          credentials: {
            accessKeyId: 'key',
            secretAccessKey: 'secret',
            sessionToken: 'session-token',
          },
        })
        const location = await store.getDownloadUrl(testCid, 'image/jpeg')
        assert(location)
        const url = new URL(location)
        expect(url.host).toBe(host)
        expect(decodeURIComponent(url.pathname)).toBe(
          `${prefix}/blocks/did:example:alice/${testCid}`,
        )
        expect(url.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256')
        expect(url.searchParams.get('X-Amz-Credential')).toContain(
          `/${region}/s3/aws4_request`,
        )
        expect(url.searchParams.get('X-Amz-Security-Token')).toBe(
          'session-token',
        )
        expect(url.searchParams.get('X-Amz-Signature')).toMatch(
          /^[a-f0-9]{64}$/,
        )
        expect(url.searchParams.get('X-Amz-Expires')).toBe('60')
        expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('host')
        expect(url.searchParams.get('response-content-type')).toBe('image/jpeg')
        expect(url.searchParams.get('response-content-disposition')).toBe(
          `attachment; filename="${testCid}"`,
        )
        expect(url.searchParams.get('response-cache-control')).toBe('private')
        expect(
          [...url.searchParams.keys()].filter((key) =>
            key.toLowerCase().startsWith('x-amz-checksum-'),
          ),
        ).toEqual([])
        expect(head).toHaveBeenCalledWith({
          Bucket: 'test-bucket',
          Key: `blocks/did:example:alice/${testCid}`,
        })
        expect(server.connectionCount).toBe(0)
      },
    )

    it('does not download the blob when creating a URL', async ({
      server,
      createBlobStore,
    }) => {
      using handler = vi
        .spyOn(server, 'handler')
        .mockImplementation((req, res) => {
          expect(req.method).toBe('HEAD')
          res.writeHead(200).end()
        })
      await using store = createBlobStore({ presignedDownloads: true })
      const location = await store.getDownloadUrl(testCid, 'text/html')
      assert(location)
      const url = new URL(location)
      expect(url.origin).toBe(server.endpoint)
      expect(url.searchParams.get('response-content-type')).toBe('text/html')
      expect(url.searchParams.get('response-content-disposition')).toContain(
        'attachment;',
      )
      expect(handler).toHaveBeenCalledOnce()
    })

    it.for([
      { name: 'a parameter', mimeType: 'text/plain; charset=utf-8' },
      { name: 'a quoted parameter', mimeType: 'text/plain; x="a b"' },
    ])(
      'keeps a content type with $name',
      async ({ mimeType }, { server, createBlobStore }) => {
        using _ = vi
          .spyOn(server, 'handler')
          .mockImplementation((req, res) => res.writeHead(200).end())
        await using store = createBlobStore({ presignedDownloads: true })
        const location = await store.getDownloadUrl(testCid, mimeType)
        assert(location)
        const url = new URL(location)
        expect(url.searchParams.get('response-content-type')).toBe(mimeType)
      },
    )

    it.for([
      { name: 'a line break', mimeType: 'text/html\r\nx-injected: 1' },
      { name: 'a NUL character', mimeType: 'text/html\0' },
      { name: 'a non-ASCII character', mimeType: 'image/jpég' },
      { name: 'surrounding whitespace', mimeType: ' image/jpeg' },
      { name: 'no value', mimeType: '' },
    ])(
      'falls back to application/octet-stream for a content type with $name',
      async ({ mimeType }, { server, createBlobStore }) => {
        using _ = vi
          .spyOn(server, 'handler')
          .mockImplementation((req, res) => res.writeHead(200).end())
        await using store = createBlobStore({ presignedDownloads: true })
        const location = await store.getDownloadUrl(testCid, mimeType)
        assert(location)
        const url = new URL(location)
        expect(url.searchParams.get('response-content-type')).toBe(
          'application/octet-stream',
        )
      },
    )

    it.for([
      { name: 'by default', presignedDownloads: undefined },
      { name: 'when disabled', presignedDownloads: false },
    ])(
      'issues no URL $name',
      async ({ presignedDownloads }, { server, createBlobStore }) => {
        using handler = vi.spyOn(server, 'handler')
        await using store = createBlobStore({ presignedDownloads })
        await expect(
          store.getDownloadUrl(testCid, 'image/jpeg'),
        ).resolves.toBeUndefined()
        expect(handler).not.toHaveBeenCalled()
      },
    )

    it('rejects missing objects before issuing a URL', async ({
      server,
      createBlobStore,
    }) => {
      using handler = vi
        .spyOn(server, 'handler')
        .mockImplementation((req, res) => {
          res.writeHead(404).end()
        })
      await using store = createBlobStore({ presignedDownloads: true })
      await expect(
        store.getDownloadUrl(testCid, 'image/jpeg'),
      ).rejects.toSatisfy((err) => err instanceof BlobNotFoundError)
      expect(handler).toHaveBeenCalledOnce()
    })

    it('preserves storage errors', async ({ server, createBlobStore }) => {
      using handler = vi
        .spyOn(server, 'handler')
        .mockImplementation((req, res) => {
          res.writeHead(403).end()
        })
      await using store = createBlobStore({ presignedDownloads: true })
      await expect(
        store.getDownloadUrl(testCid, 'image/jpeg'),
      ).rejects.toSatisfy((err) => !(err instanceof BlobNotFoundError))
      expect(handler).toHaveBeenCalledOnce()
    })
  })

  it('reaps stalled requests at requestTimeoutMs and succeeds on retry', async ({
    server,
    createBlobStore,
  }) => {
    // First request stalls, second succeeds. The SDK should reap the stalled
    // request after "requestTimeoutMs" and transparently retry, well within
    // the total "uploadTimeoutMs" budget.
    using handlerMock = vi.spyOn(server, 'handler')
    handlerMock
      .mockImplementationOnce(stallHandler)
      .mockImplementation(okHandler)

    const store = createBlobStore({
      uploadTimeoutMs: 30_000,
      requestTimeoutMs: 500,
    })

    const start = Date.now()
    await expect(store.putTemp(new Uint8Array([1, 2, 3]))).resolves.toBeTypeOf(
      'string',
    )

    expect(Date.now() - start).toBeLessThan(10_000)
    const putCalls = handlerMock.mock.calls.filter(
      ([req]) => req.method === 'PUT',
    )
    expect(putCalls.length).toBeGreaterThanOrEqual(2)
  })

  it('translates stalled connection errors into "Blob upload timed out"', async ({
    server,
    createBlobStore,
  }) => {
    // All requests stall. With retries disabled, the socket idle timeout
    // ("requestTimeoutMs") should reject the upload long before the total
    // upload budget ("uploadTimeoutMs") is exhausted.
    using _handlerMock = vi
      .spyOn(server, 'handler')
      .mockImplementation(stallHandler)

    const store = createBlobStore({
      uploadTimeoutMs: 60_000,
      requestTimeoutMs: 500,
      maxAttempts: 1,
    })

    const start = Date.now()
    await expect(store.putTemp(new Uint8Array([1, 2, 3]))).rejects.toSatisfy(
      (err) => {
        assert(err instanceof Error)
        expect(err.message).toBe('Blob upload timed out')
        assert(err.cause instanceof Error)
        expect(err.cause.name).toBe('TimeoutError')
        return true
      },
    )
    expect(Date.now() - start).toBeLessThan(10_000)
  })

  it('aborts the upload after uploadTimeoutMs', async ({
    server,
    createBlobStore,
  }) => {
    // All requests stall, and the socket idle timeout is larger than the
    // total upload budget: the AbortSignal based upload timeout should kick
    // in.
    using _handlerMock = vi
      .spyOn(server, 'handler')
      .mockImplementation(stallHandler)

    const store = createBlobStore({
      uploadTimeoutMs: 1_000,
      requestTimeoutMs: 30_000,
      maxAttempts: 1,
    })

    await expect(store.putTemp(new Uint8Array([1, 2, 3]))).rejects.toSatisfy(
      (err) => {
        assert(err instanceof Error)
        expect(err.message).toBe('Blob upload timed out')
        assert(err.cause instanceof Error)
        expect(err.cause.name).toBe('AbortError')
        return true
      },
    )
  })

  describe('downloads (getBytes)', () => {
    // The following tests characterize the behavior of the socket idle
    // timeout ("requestTimeoutMs") on the download direction, which -- unlike
    // uploads -- streams client-paced data from S3 (a slow blob consumer can
    // leave the S3 socket idle mid-transfer).
    //
    // With the installed @smithy/node-http-handler, when requestTimeout is
    // >= 6s its registration is deferred by 3s and cancelled as soon as the
    // response headers arrive. Since S3 sends response headers well within
    // 3s (unless stalled), the idle timeout does not apply while the response
    // body is being streamed.

    it('does not reap slow downloads mid-stream (requestTimeoutMs >= 6s)', async ({
      server,
      createBlobStore,
    }) => {
      const idleMs = 7_000
      using _handlerMock = vi
        .spyOn(server, 'handler')
        .mockImplementation((req, res) => {
          req.resume()
          res.writeHead(200, { 'content-length': '6' })
          res.write('foo') // Headers + first bytes sent immediately
          sleep(idleMs).then(() => res.end('bar')) // Idle > requestTimeoutMs
        })

      const store = createBlobStore({ requestTimeoutMs: 6_000 })

      const start = Date.now()
      await expect(store.getBytes(testCid)).resolves.toEqual(
        new Uint8Array(Buffer.from('foobar')),
      )
      expect(Date.now() - start).toBeGreaterThanOrEqual(idleMs)
    }, 15_000)

    it('reaps stalled downloads that never receive response headers', async ({
      server,
      createBlobStore,
    }) => {
      using _handlerMock = vi
        .spyOn(server, 'handler')
        .mockImplementation(stallHandler)

      const store = createBlobStore({
        requestTimeoutMs: 500,
        maxAttempts: 1,
      })

      const start = Date.now()
      await expect(store.getBytes(testCid)).rejects.toSatisfy((err) => {
        assert(err instanceof Error)
        expect(err.name).toBe('TimeoutError')
        return true
      })
      expect(Date.now() - start).toBeLessThan(6_000)
    })

    it('reaps slow downloads mid-stream when requestTimeoutMs < 6s', async ({
      server,
      createBlobStore,
    }) => {
      // @NOTE This characterizes why "requestTimeoutMs" should be kept above
      // 6s: below that threshold, @smithy/node-http-handler arms the socket
      // idle timeout immediately and keeps it armed while the response body
      // is being streamed, causing slow (but legitimate) downloads to fail.
      using _handlerMock = vi
        .spyOn(server, 'handler')
        .mockImplementation((req, res) => {
          req.resume()
          res.writeHead(200, { 'content-length': '6' })
          res.write('foo')
          sleep(2_000).then(() => res.end('bar')) // Idle > requestTimeoutMs
        })

      const store = createBlobStore({
        requestTimeoutMs: 500,
        maxAttempts: 1,
      })

      await expect(store.getBytes(testCid)).rejects.toThrow()
    })
  })

  describe('connection reuse', () => {
    it('shares one connection pool across stores from creator()', async ({
      server,
      createConfig,
    }) => {
      using _handlerMock = vi
        .spyOn(server, 'handler')
        .mockImplementation((req, res) => {
          req.resume()
          res.writeHead(200, { 'content-length': '3' }).end('foo')
        })

      const creator = S3BlobStore.creator(createConfig({}))
      for (let i = 0; i < 10; i++) {
        await creator(`did:example:user${i}`).getBytes(testCid)
      }

      expect(server.connectionCount).toBe(1)
    })

    it('does not cap concurrent connections', async ({
      server,
      createConfig,
    }) => {
      // Hold every response open until all requests have reached the server.
      // A capped pool (the SDK defaults to 50 sockets) would queue the excess
      // requests and never get there.
      const concurrency = 64
      let release!: () => void
      const released = new Promise<void>((resolve) => {
        release = resolve
      })
      let received = 0
      using _handlerMock = vi
        .spyOn(server, 'handler')
        .mockImplementation((req, res) => {
          req.resume()
          res.writeHead(200, { 'content-length': '3' })
          res.write('f')
          if (++received === concurrency) release()
          released.then(() => res.end('oo'))
        })

      const creator = S3BlobStore.creator(createConfig({}))
      const downloads = Array.from({ length: concurrency }, (_, i) =>
        creator(`did:example:user${i}`).getBytes(testCid),
      )

      await released
      await expect(Promise.all(downloads)).resolves.toHaveLength(concurrency)
      expect(server.connectionCount).toBe(concurrency)
    })
  })

  describe('deleteAll', () => {
    const did = 'did:example:alice'
    // Pages of keys per prefix, as listObjectsV2 returns them
    const listing: Record<string, string[][]> = {
      [`blocks/${did}/`]: [
        [`blocks/${did}/a`, `blocks/${did}/b`],
        [`blocks/${did}/c`],
      ],
      [`tmp/${did}/`]: [[]],
      [`quarantine/${did}/`]: [[`quarantine/${did}/d`]],
    }

    // Listing a prefix of `failures` rejects with its error
    const mockListing = (failures: Record<string, Error> = {}) =>
      vi.spyOn(S3.prototype, 'listObjectsV2').mockImplementation((async ({
        Prefix,
        ContinuationToken,
      }: {
        Prefix: string
        ContinuationToken?: string
      }) => {
        if (failures[Prefix]) throw failures[Prefix]
        const pages = listing[Prefix]
        const index = ContinuationToken ? Number(ContinuationToken) : 0
        const next = index + 1 < pages.length ? String(index + 1) : undefined
        return {
          Contents: pages[index].map((Key) => ({ Key })),
          IsTruncated: next !== undefined,
          NextContinuationToken: next,
          $metadata: {},
        }
      }) as never)

    it('deletes every object under the account prefixes, page by page', async ({
      createBlobStore,
    }) => {
      using list = mockListing()
      using del = vi
        .spyOn(S3.prototype, 'deleteObjects')
        .mockImplementation(async () => ({ $metadata: {} }))
      await using store = createBlobStore({})

      await store.deleteAll()

      expect(
        list.mock.calls.map(([input]) => [
          input.Prefix,
          input.ContinuationToken,
        ]),
      ).toEqual([
        [`blocks/${did}/`, undefined],
        [`blocks/${did}/`, '1'],
        [`tmp/${did}/`, undefined],
        [`quarantine/${did}/`, undefined],
      ])
      expect(
        del.mock.calls.map(([input]) =>
          input.Delete?.Objects?.map(({ Key }) => Key),
        ),
      ).toEqual([
        [`blocks/${did}/a`, `blocks/${did}/b`],
        [`blocks/${did}/c`],
        [`quarantine/${did}/d`],
      ])
    })

    it('stops once its signal aborts', async ({ createBlobStore }) => {
      using list = mockListing()
      const controller = new AbortController()
      using del = vi
        .spyOn(S3.prototype, 'deleteObjects')
        .mockImplementation(async () => {
          controller.abort()
          return { $metadata: {} }
        })
      await using store = createBlobStore({})

      await expect(
        store.deleteAll({ signal: controller.signal }),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof DOMException)
        expect(err.name).toBe('AbortError')
        return true
      })

      expect(del).toHaveBeenCalledOnce()
      expect(list).toHaveBeenCalledOnce()
      expect(list.mock.calls[0][1]).toEqual({ abortSignal: controller.signal })
    })

    it('stops once its signal aborts during a request', async ({
      createBlobStore,
    }) => {
      using list = mockListing()
      const controller = new AbortController()
      using del = vi
        .spyOn(S3.prototype, 'deleteObjects')
        .mockImplementation(async () => {
          controller.abort()
          throw new Error('Request aborted')
        })
      await using store = createBlobStore({})

      await expect(
        store.deleteAll({ signal: controller.signal }),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof DOMException)
        expect(err.name).toBe('AbortError')
        return true
      })

      expect(del).toHaveBeenCalledOnce()
      expect(list).toHaveBeenCalledOnce()
    })

    it('deletes the other batches when one fails, then throws its error', async ({
      createBlobStore,
    }) => {
      using _list = mockListing()
      const error = new Error('Internal error')
      using del = vi
        .spyOn(S3.prototype, 'deleteObjects')
        .mockImplementation(async () => ({ $metadata: {} }))
        .mockRejectedValueOnce(error)
      await using store = createBlobStore({})

      await expect(store.deleteAll()).rejects.toBe(error)

      expect(del).toHaveBeenCalledTimes(3)
    })

    it('deletes the other prefixes when a listing fails, then throws its error', async ({
      createBlobStore,
    }) => {
      const error = new Error('Service unavailable')
      using list = mockListing({ [`blocks/${did}/`]: error })
      using del = vi
        .spyOn(S3.prototype, 'deleteObjects')
        .mockImplementation(async () => ({ $metadata: {} }))
      await using store = createBlobStore({})

      await expect(store.deleteAll()).rejects.toBe(error)

      expect(list.mock.calls.map(([input]) => input.Prefix)).toEqual([
        `blocks/${did}/`,
        `tmp/${did}/`,
        `quarantine/${did}/`,
      ])
      expect(
        del.mock.calls.map(([input]) =>
          input.Delete?.Objects?.map(({ Key }) => Key),
        ),
      ).toEqual([[`quarantine/${did}/d`]])
    })

    it('names the missing permission once a listing is denied, and stops', async ({
      createBlobStore,
    }) => {
      const denied = new S3ServiceException({
        name: 'AccessDenied',
        $fault: 'client',
        $metadata: { httpStatusCode: 403 },
        message: 'Access Denied',
      })
      using list = mockListing({ [`blocks/${did}/`]: denied })
      using del = vi
        .spyOn(S3.prototype, 'deleteObjects')
        .mockImplementation(async () => ({ $metadata: {} }))
      await using store = createBlobStore({})

      await expect(store.deleteAll()).rejects.toSatisfy((err) => {
        assert(err instanceof Error)
        expect(err.message).toContain('needs s3:ListBucket')
        expect(err.cause).toBe(denied)
        return true
      })

      expect(list).toHaveBeenCalledOnce()
      expect(del).not.toHaveBeenCalled()
    })

    it('throws every failure at once, keys the store did not delete included', async ({
      createBlobStore,
    }) => {
      using _list = mockListing()
      const error = new Error('Internal error')
      using del = vi
        .spyOn(S3.prototype, 'deleteObjects')
        .mockImplementation(async () => ({ $metadata: {} }))
        .mockImplementationOnce(async () => ({
          Errors: [
            { Key: `blocks/${did}/b`, Code: 'AccessDenied', Message: 'Denied' },
          ],
          $metadata: {},
        }))
        .mockImplementationOnce(async () => ({ $metadata: {} }))
        .mockRejectedValueOnce(error)
      await using store = createBlobStore({})

      await expect(store.deleteAll()).rejects.toSatisfy((err) => {
        assert(err instanceof AggregateError)
        expect(err.errors).toHaveLength(2)
        expect(err.errors[0]).toBeInstanceOf(Error)
        expect(err.errors[0].message).toBe(
          `Failed to delete 1 of 2 objects under blocks/${did}/ (AccessDenied: Denied)`,
        )
        expect(err.errors[1]).toBe(error)
        return true
      })

      expect(del).toHaveBeenCalledTimes(3)
    })
  })

  describe('resource cleanup', () => {
    const getHandler: RequestHandler = (req, res) => {
      req.resume()
      res.writeHead(200, { 'content-length': '3' }).end('foo')
    }

    it('destroys its owned client and frees its sockets on dispose', async ({
      server,
      createBlobStore,
    }) => {
      using _handlerMock = vi
        .spyOn(server, 'handler')
        .mockImplementation(getHandler)
      using destroySpy = vi.spyOn(S3.prototype, 'destroy')

      // No client passed => the store owns the client it creates.
      const store = createBlobStore({})
      await store.getBytes(testCid)

      // The request opened a keep-alive socket that stays open until disposal.
      expect(server.openConnections).toBe(1)
      expect(destroySpy).not.toHaveBeenCalled()

      await store[Symbol.asyncDispose]()

      expect(destroySpy).toHaveBeenCalledTimes(1)
      // Destroying the client tears down its agent, closing the idle socket.
      await waitFor(() => server.openConnections === 0)
    })

    it('does not destroy an externally-provided client on dispose', async ({
      server,
      createConfig,
    }) => {
      using _handlerMock = vi
        .spyOn(server, 'handler')
        .mockImplementation(getHandler)

      const client = new S3({
        region: 'us-east-1',
        endpoint: server.endpoint,
        forcePathStyle: true,
        credentials: { accessKeyId: 'key', secretAccessKey: 'secret' },
        useDualstackEndpoint: false,
        useFipsEndpoint: false,
      })
      try {
        const destroySpy = vi.spyOn(client, 'destroy')
        const store = new S3BlobStore(
          'did:example:alice',
          createConfig({}),
          client,
        )
        await store.getBytes(testCid)

        await store[Symbol.asyncDispose]()

        // The store borrows the client; its owner is responsible for teardown.
        expect(destroySpy).not.toHaveBeenCalled()
        expect(server.openConnections).toBe(1)
      } finally {
        client.destroy()
      }
    })

    it('destroys the shared client when the creator is disposed', async ({
      server,
      createConfig,
    }) => {
      using _handlerMock = vi
        .spyOn(server, 'handler')
        .mockImplementation(getHandler)
      using destroySpy = vi.spyOn(S3.prototype, 'destroy')

      const creator = S3BlobStore.creator(createConfig({}))
      for (let i = 0; i < 3; i++) {
        await creator(`did:example:user${i}`).getBytes(testCid)
      }

      // All stores share one client, which the creator (not the stores) owns.
      expect(server.openConnections).toBe(1)
      expect(destroySpy).not.toHaveBeenCalled()

      await creator[Symbol.asyncDispose]()

      expect(destroySpy).toHaveBeenCalledTimes(1)
      await waitFor(() => server.openConnections === 0)
    })

    it('does not destroy the shared client when a creator store is disposed', async ({
      server,
      createConfig,
    }) => {
      using _handlerMock = vi
        .spyOn(server, 'handler')
        .mockImplementation(getHandler)
      using destroySpy = vi.spyOn(S3.prototype, 'destroy')

      const creator = S3BlobStore.creator(createConfig({}))
      const store = creator('did:example:alice')
      await store.getBytes(testCid)

      await store[Symbol.asyncDispose]()

      // The store does not own the shared client, so its socket stays open.
      expect(destroySpy).not.toHaveBeenCalled()
      expect(server.openConnections).toBe(1)

      await creator[Symbol.asyncDispose]()
      expect(destroySpy).toHaveBeenCalledTimes(1)
    })
  })
})
