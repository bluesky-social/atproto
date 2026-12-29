import type { ServerResponse } from 'node:http'
import { type Duplex, Transform, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import createError, { isHttpError } from 'http-errors'
import type { Dispatcher } from 'undici'
import {
  VerifyCidError,
  VerifyCidTransform,
  createDecoders,
} from '@atproto/common'
import { type AtprotoDid, isAtprotoDid } from '@atproto/did'
import type { Cid } from '@atproto/lex-data'
import {
  ACCEPT_ENCODING_COMPRESSED,
  ACCEPT_ENCODING_UNCOMPRESSED,
  buildProxiedContentEncoding,
  formatAcceptHeader,
} from '@atproto-labs/xrpc-utils'
import type { ServerConfig } from '../config.js'
import type { AppContext } from '../context.js'
import {
  Code,
  getServiceEndpoint,
  isDataplaneError,
  unpackIdentityServices,
} from '../data-plane/index.js'
import { parseCid } from '../hydration/util.js'
import { httpLogger as log } from '../logger.js'
import {
  type Middleware,
  proxyResponseHeaders,
  responseSignal,
} from '../util/http.js'
import { RATE_LIMIT_BYPASS_HEADER } from './blob-dispatcher.js'
import { BSKY_USER_AGENT } from './util.js'

export function createMiddleware(ctx: AppContext): Middleware {
  // @TODO this should be from configuration
  const maxSize = 100 * 1024 * 1024 // 100 MB

  // @NOTE Only the PDSes the operator lists have their redirect passed on, and
  // listing one assumes two things of it:
  // 1. It is trusted. Passing the redirect of any PDS on would make `/blob/`
  //    an open redirect: anyone can run a PDS for their own DID that redirects
  //    `getBlob` to a URL of their choosing, and `/blob/<their did>/<any cid>`
  //    (on the appview's domain) would then redirect there.
  // 2. It answers a HEAD to `getBlob` without redirecting it. A HEAD to
  //    `/blob/` is sent to a listed PDS as a HEAD (see streamBlob()), so a
  //    listed PDS that answers a HEAD 404 or 405 makes `/blob/` answer every
  //    HEAD for its blobs 404.
  // Any other PDS has its redirects followed, and is asked with GET.
  const { blobRedirectDownstreamHostnames: redirectHostnames } = ctx.cfg
  const returnRedirect = (url: URL) =>
    redirectHostnames.some((pattern) => matchesHostname(url.hostname, pattern))

  return async (req, res, next) => {
    const { method } = req
    if (method !== 'GET' && method !== 'HEAD') return next()
    if (!req.url?.startsWith('/blob/')) return next()
    const { length, 2: didParam, 3: cidParam } = req.url.split('/')
    if (length !== 4 || !didParam || !cidParam) return next()

    // @TODO Check sec-fetch-* headers (e.g. to prevent files from being
    // displayed as a web page) ?

    try {
      const streamOptions: StreamBlobOptions = {
        did: didParam,
        cid: cidParam,
        method,
        signal: responseSignal(res),
        // Because we will be verifying the CID, we need to ensure that the
        // upstream response can be de-compressed. We do this by negotiating the
        // "accept-encoding" header based on the downstream client's capabilities.
        acceptEncoding: buildProxiedContentEncoding(
          req.headers['accept-encoding'],
          ctx.cfg.proxyPreferCompressed,
        ),
        returnRedirect,
      }

      const factory: StreamBlobFactory = (
        upstream,
        { cid, did, url, method },
      ) => {
        if (method === 'HEAD') {
          // There is no body to check the CID against: pass on what the PDS
          // says about the blob, its content-length included.
          setSecurityHeaders(res)
          proxyResponseHeaders(upstream, res)
          res.end()
          return discardBody()
        }

        const encoding = upstream.headers['content-encoding']
        const verifier = createCidVerifier(cid, encoding, maxSize)

        const logError = (err: unknown) => {
          log.warn(
            { err, did, cid: cid.toString(), pds: url.origin },
            'blob resolution failed during transmission',
          )
        }

        const onError = (err: unknown) => {
          // No need to pipe the data (verifier) into the response, as it is
          // "errored". The response processing will continue in the "catch"
          // block below (because streamBlob() will reject the promise in case
          // of "error" event on the writable stream returned by the factory).
          clearTimeout(graceTimer)
          logError(err)
        }

        // Catch any error that occurs before the timer bellow is triggered.
        // The promise returned by streamBlob() will be rejected as soon as
        // the verifier errors.
        verifier.on('error', onError)

        // The way I/O work, it is likely that, in case of small payloads, the
        // full upstream response is already buffered at this point. In order to
        // return a 404 instead of a broken response stream, we allow the event
        // loop to to process any pending I/O events before we start piping the
        // bytes to the response. For larger payloads, the response will look
        // like a 200 with a broken chunked response stream. The only way around
        // that would be to buffer the entire response before piping it to the
        // response, which will hurt latency (need the full payload) and memory
        // usage (either RAM or DISK). Since this is more of an edge case, we
        // allow the broken response stream to be sent.
        const graceTimer = setTimeout(() => {
          verifier.off('error', onError)

          setSecurityHeaders(res)

          // @TODO Add a cache-control header ?
          // @TODO Add content-disposition header (to force download) ?

          proxyResponseHeaders(upstream, res)

          // Force chunked encoding. This is required because the verifier will
          // trigger an error *after* the last chunk has been passed through.
          // Because the number of bytes sent will match the content-length, the
          // HTTP response will be considered "complete" by the HTTP server. At
          // this point, only trailers headers could indicate that an error
          // occurred, but that is not the behavior we expect.
          res.removeHeader('content-length')

          // From this point on, triggering the next middleware (including any
          // error handler) can be problematic because content-type,
          // content-encoding, etc. headers have already been set. Because of
          // this, we make sure that res.headersSent is set to true, preventing
          // another error handler middleware from being called (from the catch
          // block bellow). Not flushing the headers here would require to
          // revert the headers set from this middleware (which we don't do for
          // now).
          res.flushHeaders()

          // Pipe the verifier output into the HTTP response
          void pipeline([verifier, res]).catch(logError)
        }, 10) // 0 works too. Allow for additional data to come in for 10ms.

        // Write the upstream response into the verifier.
        return verifier
      }

      const redirect = await streamBlob(ctx, streamOptions, factory)
      if (redirect) {
        // Passing the redirect on is safe: the PDS checked the account and the
        // blob before redirecting, and streamBlob() the appview's takedown.
        setSecurityHeaders(res)
        // A presigned URL expires, so neither a cache nor the client may keep
        // the redirect: no-store, and 307 rather than a permanent status.
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Location', redirect.href)
        res.statusCode = 307
        res.end()
      }
    } catch (err) {
      if (res.headersSent || res.destroyed) {
        res.destroy()
      } else if (err instanceof VerifyCidError) {
        // @NOTE This only works because of the graceTimer above. It will also
        // only be triggered for small payloads.
        next(createError(404, err.message))
      } else if (isHttpError(err)) {
        next(err)
      } else {
        next(createError(502, 'Upstream Error', { cause: err }))
      }
    }
  }
}

export type StreamBlobOptions = {
  cid: string
  did: string
  acceptEncoding?: string
  /**
   * The method of the client, GET by default. A HEAD is only sent as a HEAD to
   * a PDS whose redirect is returned (see {@link returnRedirect}), and as a GET
   * to any other: the factory gets the method that was sent.
   */
  method?: 'GET' | 'HEAD'
  signal?: AbortSignal
  /**
   * Given the `getBlob` URL of the PDS, whether to resolve to the URL it
   * redirects to, without following it or calling the factory. Such a URL
   * must be https with no userinfo, or the request fails with a 502. Return
   * true only for a PDS that answers a HEAD to `getBlob` without redirecting
   * it, as a HEAD is sent to such a PDS as a HEAD (see {@link method}).
   */
  returnRedirect?: (url: URL) => boolean
}

export type StreamBlobFactory = (
  data: Dispatcher.StreamFactoryData,
  info: {
    url: URL
    did: AtprotoDid
    cid: Cid
    /** The method sent to the PDS. The response to a HEAD has no body. */
    method: 'GET' | 'HEAD'
  },
) => Writable

export async function streamBlob(
  ctx: AppContext,
  options: StreamBlobOptions,
  factory: StreamBlobFactory,
): Promise<URL | undefined> {
  const source = await resolveBlobSource(ctx, options.did, options.cid)
  const { did, cid } = source
  const url = new URL(`/xrpc/com.atproto.sync.getBlob`, source.origin)
  url.searchParams.set('did', did)
  url.searchParams.set('cid', cid.toString())

  const headers = getBlobHeaders(ctx.cfg, url)
  const returnRedirect = options.returnRedirect?.(url) ?? false
  // @NOTE A PDS may redirect a GET to a URL that only accepts a GET (such as a
  // URL presigned for GET), which would answer a HEAD client 403 if the
  // redirect of a GET were returned for a HEAD. So a HEAD is sent as a HEAD to
  // a PDS whose redirect is returned, which `returnRedirect` assumes answers
  // it without redirecting. Any other PDS is asked with GET, as some
  // implementations answer a HEAD 404 or 405 (not every router routes a HEAD
  // to GET handlers).
  // If this ever causes bandwidth issues (a HEAD to `/blob/` for a PDS that is
  // not listed downloads the whole blob, up to 100 MB), another strategy is to
  // send a HEAD to every PDS, and fall back to GET when it answers 405 or 501.
  // A PDS that answers a HEAD 404 would then get every HEAD answered 404, as
  // that is also the answer to a missing blob.
  const method = returnRedirect ? (options.method ?? 'GET') : 'GET'

  headers.set(
    'accept-encoding',
    options.acceptEncoding ||
      formatAcceptHeader(
        ctx.cfg.proxyPreferCompressed
          ? ACCEPT_ENCODING_COMPRESSED
          : ACCEPT_ENCODING_UNCOMPRESSED,
      ),
  )

  let headersReceived = false
  let redirect: URL | undefined

  return ctx.blobDispatcher
    .stream(
      {
        method,
        origin: url.origin,
        path: url.pathname + url.search,
        headers,
        signal: options.signal,
        // 0 skips the dispatcher's redirect interceptor, so that a redirect
        // reaches the callback below (undici's types omit this option).
        ...(returnRedirect && { maxRedirections: 0 }),
      },
      (upstream) => {
        headersReceived = true

        if (returnRedirect && REDIRECT_STATUS_CODES.has(upstream.statusCode)) {
          redirect = parseRedirectLocation(upstream.headers.location, url)
          // Discard the body, so that the connection can be reused.
          if (redirect) return discardBody()

          // Never log the location (not even as the error's cause): a
          // presigned URL grants access on its own.
          log.warn(
            {
              did,
              cid: cid.toString(),
              pds: url.origin,
              status: upstream.statusCode,
            },
            'blob resolution got an invalid redirect upstream',
          )

          throw createError(502, 'Upstream Error')
        }

        if (upstream.statusCode !== 200) {
          log.warn(
            {
              did,
              cid: cid.toString(),
              pds: url.origin,
              status: upstream.statusCode,
            },
            `blob resolution failed upstream`,
          )

          throw upstream.statusCode >= 400 && upstream.statusCode < 500
            ? createError(404, 'Blob not found', { cause: upstream }) // 4xx => 404
            : createError(502, 'Upstream Error', { cause: upstream }) // !200 && !4xx => 502
        }

        return factory(upstream, { url, did, cid, method })
      },
    )
    .then(() => redirect)
    .catch((err) => {
      // Is this a connection error, or a stream error ?
      if (!headersReceived) {
        // connection error, dns error, headers timeout, ...
        log.warn(
          { err, did, cid: cid.toString(), pds: url.origin },
          'blob resolution failed during connection',
        )

        throw createError(502, 'Upstream Error', { cause: err })
      }

      throw err
    })
}

function discardBody() {
  return new Writable({ write: (_, __, cb) => cb() })
}

// @NOTE The statuses undici's redirect interceptor follows.
const REDIRECT_STATUS_CODES = new Set([300, 301, 302, 303, 307, 308])

/**
 * Where a PDS redirect points, if a client may be sent there: https only (as
 * the blob dispatcher requires to follow it) and without userinfo.
 */
function parseRedirectLocation(location: unknown, base: URL) {
  if (typeof location !== 'string') return undefined
  const url = URL.parse(location, base.href)
  if (url?.protocol !== 'https:' || url.username || url.password) {
    return undefined
  }
  return url
}

/**
 * Make sure that the content served from the bsky api domain cannot be used to
 * perform XSS attacks (by serving HTML pages).
 */
function setSecurityHeaders(res: ServerResponse) {
  res.setHeader('Content-Security-Policy', `default-src 'none'; sandbox`)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('X-XSS-Protection', '0')
}

function parseBlobParams(params: { cid: string; did: string }) {
  const { cid, did } = params
  if (!isAtprotoDid(did)) throw createError(400, 'Invalid did')
  const cidObj = parseCid(cid)
  if (!cidObj) throw createError(400, 'Invalid cid')
  return { cid: cidObj, did }
}

type BlobSourceResolution = {
  did: AtprotoDid
  cid: Cid
  origin: string
}

export type ResolveBlobSourceOptions = {
  /**
   * Also refuse the blobs of an account its PDS has taken down or deactivated
   * (the appview's `upstreamStatus`), or that no longer exists. The blob route leaves this off: it asks the
   * PDS for the blob, and the PDS refuses such an account itself. A caller that reads
   * the blob without asking the PDS (`/blob-source`, whose callers may read it
   * from the PDS's object storage) has no other check, so it sets this.
   */
  checkActor?: boolean
}

/** Resolve blob policy and its PDS without accessing the blob itself. */
export async function resolveBlobSource(
  ctx: AppContext,
  didParam: string,
  cidParam: string,
  options: ResolveBlobSourceOptions = {},
): Promise<BlobSourceResolution> {
  const { did, cid } = parseBlobParams({ did: didParam, cid: cidParam })
  const { dataplane } = ctx
  const [identity, { takenDown }, actors] = await Promise.all([
    dataplane.getIdentityByDid({ did }).catch((err) => {
      if (isDataplaneError(err, Code.NotFound)) {
        return undefined
      }
      throw err
    }),
    dataplane.getBlobTakedown({ did, cid: cid.toString() }),
    options.checkActor ? dataplane.getActors({ dids: [did] }) : undefined,
  ])

  if (takenDown) {
    throw createError(404, 'Blob not found')
  }

  if (actors) {
    // What `getBlob` refuses on is the PDS's own account state: the `#account`
    // status the appview keeps as `upstreamStatus` (takendown or deactivated),
    // and a repo the PDS no longer has. The appview removes a deleted account's
    // actor row, so `exists` stands in for that last one: the PDS deletes the
    // account's blobs on deletion, but best-effort, so an object can outlive it.
    // It also refuses an account the appview has not indexed yet, which `/blob`
    // would serve; the appview emits no blob URLs for such an account, so that
    // costs nothing in practice, and the safe side is the right one to err on.
    // The appview's own takedown (`takenDown`) and its tombstone are not the
    // PDS's state, and `/blob` serves the blob whatever they say, so they are
    // not tested here. An answer with no entry means the state is unknown, not
    // that it is fine: that is an error, and a caller that gets one goes
    // through `/blob`.
    const actor = actors.actors[0]
    if (!actor) {
      throw createError(502, 'Upstream Error')
    }
    if (
      !actor.exists ||
      (actor.upstreamStatus && actor.upstreamStatus !== 'active')
    ) {
      throw createError(404, 'Blob not found')
    }
  }

  const services = identity && unpackIdentityServices(identity.services)
  const pds =
    services &&
    getServiceEndpoint(services, {
      id: 'atproto_pds',
      type: 'AtprotoPersonalDataServer',
    })

  if (!pds) {
    throw createError(404, 'Origin not found')
  }

  return { did, cid, origin: new URL(pds).origin }
}

function getBlobHeaders(
  {
    blobRateLimitBypassKey: bypassKey,
    blobRateLimitBypassHostname: bypassHostname,
  }: ServerConfig,
  url: URL,
): Map<string, string> {
  const headers = new Map<string, string>()

  headers.set('user-agent', BSKY_USER_AGENT)

  if (
    bypassKey &&
    bypassHostname &&
    matchesHostname(url.hostname, bypassHostname)
  ) {
    headers.set(RATE_LIMIT_BYPASS_HEADER, bypassKey)
  }

  return headers
}

/**
 * Whether `hostname` is `pattern`, or, for a pattern with a leading dot (such
 * as ".example.com"), one of its subdomains (but not "example.com" itself).
 */
export function matchesHostname(hostname: string, pattern: string): boolean {
  return pattern.startsWith('.')
    ? hostname.endsWith(pattern)
    : hostname === pattern
}

/**
 * This function creates a passthrough stream that will decompress (if needed)
 * and verify the CID of the input stream. The output data will be identical to
 * the input data.
 *
 * If you need the un-compressed data, you should use a decompress + verify
 * pipeline instead.
 */
function createCidVerifier(
  cid: Cid,
  encoding?: string | string[],
  maxSize?: number,
): Duplex {
  // If the upstream content is compressed, we do not want to return a
  // de-compressed stream here. Indeed, the "compression" middleware will
  // compress the response before it is sent downstream, if it is not already
  // compressed. Because of this, it is preferable to return the content as-is
  // to avoid re-compressing it.
  //
  // We do still want to be able to verify the CID, which requires decompressing
  // the input bytes.
  //
  // To that end, we create a passthrough in order to "tee" the stream into two
  // streams: one that will be sent, unaltered, downstream, and a pipeline that
  // will be used to decompress & verify the CID (discarding de-compressed
  // data).

  const decoders = createDecoders(encoding, {
    maxSize,
    maxSizeError: () => createError(400, 'Blob too large'),
  })
  const verifier = new VerifyCidTransform(cid)

  const pipelineController = new AbortController()
  const pipelineStreams: Duplex[] = [...decoders, verifier]
  const pipelineInput = pipelineStreams[0]!

  // Create a promise that will resolve if, and only if, the decoding and
  // verification succeed.
  const pipelinePromise: Promise<null | Error> = pipeline(pipelineStreams, {
    signal: pipelineController.signal,
  }).then(
    () => null,
    (err) => {
      const error = asError(err)

      // the data being processed by the pipeline is invalid (e.g. invalid
      // compressed content, non-matching the CID, ...). If that occurs, we can
      // destroy the passthrough (this allows not to wait for the "flush" event
      // to propagate the error).
      passthrough.destroy(error)

      return error
    },
  )

  // We don't care about the (un-compressed) data, we only use the verifier to
  // detect any error through the pipelinePromise. We still need to pass the
  // verifier into flowing mode to ensure that the pipelinePromise resolves.
  verifier.resume()

  const passthrough = new Transform({
    transform(chunk, encoding, callback) {
      pipelineInput.write(chunk, encoding)
      callback(null, chunk)
    },
    flush(callback) {
      // End the input stream, which will resolve the pipeline promise
      pipelineInput.end()
      // End the pass-through stream according to the result of the pipeline
      pipelinePromise.then(callback)
    },
    destroy(err, callback) {
      pipelineController.abort() // Causes pipeline() to destroy all streams
      callback(err)
    },
  })

  return passthrough
}

function asError(err: unknown): Error {
  return err instanceof Error
    ? err
    : new Error('Processing failed', { cause: err })
}
