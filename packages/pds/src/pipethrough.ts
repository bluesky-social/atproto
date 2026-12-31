import type { IncomingHttpHeaders, ServerResponse } from 'node:http'
import {
  type Duplex,
  PassThrough,
  type Readable,
  finished,
  pipeline,
} from 'node:stream'
import type { Request } from 'express'
import { Agent, type Dispatcher, Pool, interceptors } from 'undici'
import {
  createDecoders,
  getServiceEndpoint,
  omit,
  streamToNodeBuffer,
} from '@atproto/common'
import type { RpcPermissionMatch } from '@atproto/oauth-scopes'
import {
  type CatchallHandler,
  type HandlerPipeThroughBuffer,
  type HandlerPipeThroughStream,
  InternalServerError,
  InvalidRequestError,
  ResponseType,
  XRPCError as XRPCServerError,
  excludeErrorResult,
  parseReqNsid,
} from '@atproto/xrpc-server'
import {
  createLimitedLookup,
  createUnicastLookup,
  isUnicastIp,
  untrustedDestinationInterceptor,
} from '@atproto-labs/fetch-node'
import { buildProxiedContentEncoding } from '@atproto-labs/xrpc-utils'
import { AuthScope, isAccessPrivileged } from './auth-scope.js'
import type { ProxyConfig } from './config/config.js'
import type { AppContext } from './context.js'
import { com, tools } from './lexicons/index.js'
import { httpLogger } from './logger.js'
import {
  type ProxyMessage,
  type ProxyRoute,
  proxyDispatchChannel,
  proxyErrorChannel,
  proxyResponseChannel,
} from './pipethrough-diagnostics.js'
import {
  ProxyLimitExceededError,
  type ProxyLimiter,
  limiterInterceptor,
} from './proxy-limiter.js'

/**
 * `dns.lookup`, one call at a time: how user named hosts are resolved with
 * `PDS_USE_SYSTEM_DNS_LOOKUP`. Shared by `safeFetch` and every proxy agent, so
 * that together they hold one libuv threadpool thread at most.
 */
export const safeSystemDnsLookup = createLimitedLookup()

/**
 * @param trustedUrls - The URLs of the services the operator configured, whose
 * origins the agent does not report as untrusted destinations.
 */
export function buildProxyAgent(
  cfg: ProxyConfig,
  limiter?: ProxyLimiter,
  trustedUrls: Iterable<string> = [],
): Dispatcher {
  const agent = new Agent({
    allowH2: cfg.allowHTTP2,
    headersTimeout: cfg.headersTimeout,
    maxResponseSize: cfg.maxResponseSize,
    bodyTimeout: cfg.bodyTimeout,
    factory: cfg.disableSsrfProtection
      ? undefined
      : (origin, opts) => {
          const { protocol, hostname } =
            origin instanceof URL ? origin : new URL(origin)
          if (protocol !== 'https:') {
            throw new Error(`Forbidden protocol "${protocol}"`)
          }
          if (isUnicastIp(hostname) === false) {
            throw new Error('Hostname resolved to non-unicast address')
          }
          return new Pool(origin, opts)
        },
    connect: {
      // @NOTE Hostnames come from DID documents, so whoever controls one picks
      // the nameservers that answer: `createResolverLookup` keeps unresponsive
      // ones off libuv's threadpool.
      lookup: cfg.disableSsrfProtection
        ? undefined
        : createUnicastLookup({
            lookup: cfg.useSystemDnsLookup ? safeSystemDnsLookup : undefined,
          }),
    },
  })

  return agent.compose(
    // compose() wraps in list order, so the first interceptor is the innermost
    // one. The limiter has to be inside the retry interceptor for a retried
    // attempt to count against the limit like any other request on the wire,
    // and so does the untrusted destination report for a retried attempt to
    // be reported.
    cfg.disableSsrfProtection
      ? noopInterceptor
      : untrustedDestinationInterceptorExcept(trustedUrls),
    limiter ? limiterInterceptor(limiter) : noopInterceptor,
    cfg.maxRetries > 0
      ? interceptors.retry({
          statusCodes: [], // Only retry on socket errors
          methods: ['GET', 'HEAD'],
          maxRetries: cfg.maxRetries,
        })
      : noopInterceptor,
  )
}

// https://github.com/nodejs/undici/pull/5443
const noopInterceptor: Dispatcher.DispatcherComposeInterceptor = (dispatch) =>
  dispatch

/**
 * Reports the requests dispatched to any origin but those of `trustedUrls` as
 * sent to an untrusted destination.
 */
function untrustedDestinationInterceptorExcept(
  trustedUrls: Iterable<string>,
): Dispatcher.DispatcherComposeInterceptor {
  const trustedOrigins = new Set(Array.from(trustedUrls, toOrigin))
  if (!trustedOrigins.size) return untrustedDestinationInterceptor

  return (dispatch) => {
    const reported = untrustedDestinationInterceptor(dispatch)
    return (opts, handler) =>
      opts.origin != null && trustedOrigins.has(toOrigin(opts.origin))
        ? dispatch(opts, handler)
        : reported(opts, handler)
  }
}

function toOrigin(url: string | URL): string {
  return (url instanceof URL ? url : new URL(url)).origin
}

export const proxyHandler = (ctx: AppContext): CatchallHandler => {
  const performAuth = ctx.authVerifier.authorization<RpcPermissionMatch>({
    authorize: (permissions, { params }) => permissions.assertRpc(params),
  })
  const performInboxAuth = ctx.authVerifier.authorization<RpcPermissionMatch>({
    additional: [AuthScope.Takendown],
    authorize: (permissions, { params }) => permissions.assertRpc(params),
  })

  // @NOTE Errors are thrown, for the xrpc-server catchall to handle them as
  // errors of the request.
  return async (req, res) => {
    // /!\ Hot path
    if (
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      req.method !== 'POST'
    ) {
      throw new XRPCServerError(
        ResponseType.InvalidRequest,
        'XRPC requests only supports GET and POST',
      )
    }

    const body = req.method === 'POST' ? req : undefined
    if (body != null && !body.readable) {
      // Body was already consumed by a previous middleware
      throw new InternalServerError('Request body is not readable')
    }

    const lxm = parseReqNsid(req)
    if (isProtectedMethod(lxm)) {
      throw new InvalidRequestError('Bad token method', 'InvalidToken')
    }

    const {
      url: origin,
      did,
      serviceId,
      isConfiguredAppView,
      isConfiguredChat,
    } = await parseProxyInfo(ctx, req, lxm)
    // Phase 1 of service auth updates: the scope check sees the combined
    // did#serviceId form (so OAuth callers' rpc:?aud=did#service scopes
    // match), while the outbound service-auth JWT keeps bare-DID aud
    // regardless of session type.
    const scopeAud = `${did}#${serviceId}`
    const tokenAud = did

    const authResult = await (
      lxm.startsWith('tools.ozone.inbox.') ? performInboxAuth : performAuth
    )({
      req,
      res,
      params: { lxm, aud: scopeAud },
    })

    const { credentials } = excludeErrorResult(authResult)

    if (
      credentials.type === 'access' &&
      !isAccessPrivileged(credentials.scope) &&
      isPrivilegedMethod(lxm)
    ) {
      throw new InvalidRequestError('Bad token method', 'InvalidToken')
    }

    const headers: IncomingHttpHeaders = {
      'accept-encoding': req.headers['accept-encoding'] || 'identity',
      'accept-language': req.headers['accept-language'],
      'atproto-accept-labelers': req.headers['atproto-accept-labelers'],
      ...getAtprotoPassthroughHeaders(req.headers),
      // @NOTE deprecated; use `x-atproto-bsky-topics`
      'x-bsky-topics': req.headers['x-bsky-topics'],

      'content-type': body && req.headers['content-type'],
      'content-encoding': body && req.headers['content-encoding'],
      'content-length': body && req.headers['content-length'],

      authorization: `Bearer ${await ctx.serviceAuthJwt(credentials.did, tokenAud, lxm)}`,
    }

    const dispatchOptions: Dispatcher.RequestOptions = {
      origin,
      method: req.method,
      path: req.originalUrl,
      body,
      headers,
    }

    const agent = proxyAgentFor(ctx, isConfiguredAppView, isConfiguredChat)
    const message = proxyMessage(req, 'catchall', did, serviceId)

    await pipethroughStream(
      ctx,
      req,
      agent,
      dispatchOptions,
      (upstream) => {
        res.status(upstream.statusCode)

        for (const [name, val] of responseHeaders(upstream.headers)) {
          res.setHeader(name, val)
        }

        // Note that we should not need to manually handle errors here (e.g. by
        // destroying the response), as the http server will handle them for us.
        res.on('error', logResponseError)

        // Tell undici to write the upstream response directly to the response
        return res
      },
      message,
    )
  }
}

export type PipethroughOptions = {
  /**
   * Specify the issuer (requester) for service auth. If not provided, no
   * authorization headers will be added to the request.
   */
  iss?: string

  /**
   * Override the audience for service auth. If not provided, the audience will
   * be determined based on the proxy service.
   */
  aud?: string

  /**
   * Override the lexicon method for service auth. If not provided, the lexicon
   * method will be determined based on the request path.
   */
  lxm?: string
}

export async function pipethrough(
  ctx: AppContext,
  req: Request,
  options?: PipethroughOptions,
): Promise<
  HandlerPipeThroughStream & {
    stream: Readable
    headers: Record<string, string>
    encoding: string
  }
> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    // pipethrough() is used from within xrpcServer handlers, which means that
    // the request body either has been parsed or is a readable stream that has
    // been piped for decoding & size limiting. Because of this, forwarding the
    // request body requires re-encoding it. Since we currently do not use
    // pipethrough() with procedures, proxying of request body is not
    // implemented.
    throw new InternalServerError(
      `Proxying of ${req.method} requests is not supported`,
    )
  }

  const lxm = parseReqNsid(req)

  const {
    url: origin,
    did: aud,
    serviceId,
    isConfiguredAppView,
    isConfiguredChat,
  } = await parseProxyInfo(ctx, req, lxm)

  const dispatchOptions: Dispatcher.RequestOptions = {
    origin,
    method: req.method,
    path: req.originalUrl,
    headers: {
      'accept-language': req.headers['accept-language'],
      'atproto-accept-labelers': req.headers['atproto-accept-labelers'],
      ...getAtprotoPassthroughHeaders(req.headers),
      // @NOTE deprecated; use `x-atproto-bsky-topics`
      'x-bsky-topics': req.headers['x-bsky-topics'],

      // Because we sometimes need to interpret the response (e.g. during
      // read-after-write, through asPipeThroughBuffer()), we need to ask the
      // upstream server for an encoding that both the requester and the PDS can
      // understand. Since we might have to do the decoding ourselves, we will
      // use our own preferences (and weight) to negotiate the encoding.
      'accept-encoding': buildProxiedContentEncoding(
        req.headers['accept-encoding'],
        ctx.cfg.proxy.preferCompressed,
      ),

      authorization: options?.iss
        ? `Bearer ${await ctx.serviceAuthJwt(options.iss, options.aud ?? aud, options.lxm ?? lxm)}`
        : undefined,
    },

    // Use a high water mark to buffer more data while performing async
    // operations before this stream is consumed. This is especially useful
    // while processing read-after-write operations.
    highWaterMark: 2 * 65536, // twice the default (64KiB)
  }

  const { headers, body } = await pipethroughRequest(
    ctx,
    req,
    proxyAgentFor(ctx, isConfiguredAppView, isConfiguredChat),
    dispatchOptions,
    proxyMessage(req, 'handler', aud, serviceId),
  )

  return {
    encoding: safeString(headers['content-type']) ?? 'application/json',
    headers: Object.fromEntries(responseHeaders(headers)),
    stream: body,
  }
}

// Request setup/formatting
// -------------------

function getAtprotoPassthroughHeaders(
  headers: IncomingHttpHeaders,
): IncomingHttpHeaders {
  // @NOTE node lower-cases all incoming header names, so a case-sensitive
  // prefix check is sufficient here. This runs on the request hot path, so we
  // build the result imperatively rather than via intermediate arrays.
  const result: IncomingHttpHeaders = {}
  for (const name in headers) {
    if (name.startsWith('x-atproto-')) {
      result[name] = headers[name]
    }
  }
  return result
}

export function computeProxyTo(
  ctx: AppContext,
  req: Request,
  lxm: string,
): string {
  const proxyToHeader = req.header('atproto-proxy')
  if (proxyToHeader) return proxyToHeader

  const service = defaultService(ctx, lxm)
  if (service.serviceInfo) {
    return `${service.serviceInfo.did}#${service.serviceId}`
  }

  throw new InvalidRequestError(`No service configured for ${lxm}`)
}

// Bare-DID portion of `proxyTo`, suitable as a service-auth JWT audience
// (Phase 1 of service auth updates).
export function bareDidFromProxyTo(proxyTo: string): string {
  const hashIndex = proxyTo.indexOf('#')
  return hashIndex === -1 ? proxyTo : proxyTo.slice(0, hashIndex)
}

export type ProxyInfo = {
  url: string
  did: string
  serviceId: string
  /**
   * Whether {@link url} is this PDS's configured AppView, which the operator
   * set, rather than one resolved from a (user controlled) DID document.
   */
  isConfiguredAppView: boolean
  isConfiguredChat: boolean
}

export async function parseProxyInfo(
  ctx: AppContext,
  req: Request,
  lxm: string,
): Promise<ProxyInfo> {
  // /!\ Hot path

  const proxyToHeader = req.header('atproto-proxy')
  if (proxyToHeader) return parseProxyHeader(ctx, proxyToHeader)

  const { serviceId, serviceInfo } = defaultService(ctx, lxm)
  if (serviceInfo) {
    return {
      ...serviceInfo,
      serviceId,
      isConfiguredAppView: serviceInfo === ctx.cfg.bskyAppView,
      isConfiguredChat: serviceInfo === ctx.cfg.bskyChat,
    }
  }

  throw new InvalidRequestError(`No service configured for ${lxm}`)
}

export const parseProxyHeader = async (
  // Using subset of AppContext for testing purposes
  ctx: Pick<AppContext, 'cfg' | 'idResolver'>,
  proxyTo: string,
): Promise<ProxyInfo> => {
  // /!\ Hot path

  const hashIndex = proxyTo.indexOf('#')

  if (hashIndex === 0) {
    throw new InvalidRequestError('no did specified in proxy header')
  }

  if (hashIndex === -1 || hashIndex === proxyTo.length - 1) {
    throw new InvalidRequestError('no service id specified in proxy header')
  }

  // More than one hash
  if (proxyTo.indexOf('#', hashIndex + 1) !== -1) {
    throw new InvalidRequestError('invalid proxy header format')
  }

  // Basic validation
  if (proxyTo.includes(' ')) {
    throw new InvalidRequestError('proxy header cannot contain spaces')
  }

  const did = proxyTo.slice(0, hashIndex)
  const serviceId = proxyTo.slice(hashIndex + 1)

  // Special case a configured appview, while still proxying correctly any other appview
  if (
    ctx.cfg.bskyAppView &&
    proxyTo === `${ctx.cfg.bskyAppView.did}#bsky_appview`
  ) {
    return {
      did,
      url: ctx.cfg.bskyAppView.url,
      serviceId,
      isConfiguredAppView: true,
      isConfiguredChat: false,
    }
  }

  if (ctx.cfg.bskyChat && proxyTo === `${ctx.cfg.bskyChat.did}#bsky_chat`) {
    return {
      did,
      url: ctx.cfg.bskyChat.url,
      serviceId,
      isConfiguredAppView: false,
      isConfiguredChat: true,
    }
  }

  const didDoc = await ctx.idResolver.did.resolve(did)
  if (!didDoc) {
    throw new InvalidRequestError('could not resolve proxy did')
  }

  const url = getServiceEndpoint(didDoc, { id: `#${serviceId}` })
  if (!url) {
    throw new InvalidRequestError('could not resolve proxy did service url')
  }

  return {
    did,
    url,
    serviceId,
    isConfiguredAppView: false,
    isConfiguredChat: false,
  }
}

/**
 * Only the configured AppView and Chat skip SSRF protection. Every other target,
 * including any URL resolved from a DID document, goes through the protected
 * {@link AppContext.proxyAgent}.
 */
function proxyAgentFor(
  ctx: AppContext,
  isConfiguredAppView: boolean,
  isConfiguredChat: boolean,
): Dispatcher {
  if (isConfiguredAppView && ctx.appViewProxyAgent) {
    return ctx.appViewProxyAgent
  }
  if (isConfiguredChat && ctx.chatProxyAgent) {
    return ctx.chatProxyAgent
  }
  return ctx.proxyAgent
}

/**
 * Utility function that wraps the undici stream() function and handles request
 * and response errors by wrapping them in XRPCError instances. This function is
 * more efficient than "pipethroughRequest" when a writable stream to pipe the
 * upstream response to is available.
 */
async function pipethroughStream(
  ctx: AppContext,
  req: Request,
  agent: Dispatcher,
  dispatchOptions: Dispatcher.RequestOptions,
  successStreamFactory: Dispatcher.StreamFactory,
  message?: ProxyMessage,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (message) proxyDispatchChannel.publish(message)
    void agent
      .stream(dispatchOptions, (upstream) => {
        if (message) {
          message.statusCode = upstream.statusCode
          proxyResponseChannel.publish(message)
        }

        if (upstream.statusCode >= 400) {
          const passThrough = new PassThrough()

          void tryParsingError(
            upstream.headers,
            passThrough,
            ctx.cfg.proxy.maxResponseSize,
          ).then((parsed) => {
            const xrpcError = new PipethroughUpstreamError(upstream, parsed, {
              cause: dispatchOptions,
            })

            reject(xrpcError)
          }, reject)

          return passThrough
        }

        const writable = successStreamFactory(upstream)

        // As soon as the control was passed to the writable stream (i.e. by
        // returning the writable hereafter), pipethroughStream() is considered
        // to have succeeded. Any error occurring while writing upstream data to
        // the writable stream should be handled through the stream's error
        // state (i.e. successStreamFactory() must ensure that error events on
        // the returned writable will be handled).
        resolve()

        return writable
      })
      // The following catch block will be triggered with either network errors
      // or writable stream errors. In the latter case, the promise will already
      // be resolved, and reject()ing it there after will have no effect. Those
      // error would still be logged by the successStreamFactory() function.
      .catch((err: unknown) => handleUpstreamRequestError(req, err, message))
      .catch(reject)
  })
}

/**
 * Utility function that wraps the undici request() function and handles request
 * and response errors by wrapping them in XRPCError instances.
 */
async function pipethroughRequest(
  ctx: AppContext,
  req: Request,
  agent: Dispatcher,
  dispatchOptions: Dispatcher.RequestOptions,
  message?: ProxyMessage,
) {
  // HandlerPipeThroughStream requires a readable stream to be returned, so we
  // use the (less efficient) request() function instead.

  if (message) proxyDispatchChannel.publish(message)
  const upstream = await agent
    .request(dispatchOptions)
    .catch((err: unknown) => handleUpstreamRequestError(req, err, message))

  if (message) {
    message.statusCode = upstream.statusCode
    message.body = upstream.body
    proxyResponseChannel.publish(message)
  }

  if (upstream.statusCode >= 400) {
    const parsed = await tryParsingError(
      upstream.headers,
      upstream.body,
      ctx.cfg.proxy.maxResponseSize,
    )

    throw new PipethroughUpstreamError(upstream, parsed, {
      cause: dispatchOptions,
    })
  }

  return upstream
}

function handleUpstreamRequestError(
  req: Request,
  err: unknown,
  proxy?: ProxyMessage,
): never {
  if (proxy) {
    proxy.error = err
    proxy.limited = limitExceeded(err) !== undefined
    proxyErrorChannel.publish(proxy)
  }

  throwIfLimitExceeded(req.res, err)

  const message = 'Upstream service unreachable'
  const logger = isPinoHttpRequest(req) ? req.log : httpLogger
  logger.error({ err }, message)
  throw new XRPCServerError(ResponseType.UpstreamFailure, message, undefined, {
    cause: err,
  })
}

/**
 * The message the proxy channels publish for a request, when they have
 * subscribers.
 */
function proxyMessage(
  req: Request,
  route: ProxyRoute,
  did: string,
  serviceId: string,
): ProxyMessage | undefined {
  if (!proxyDispatchChannel.hasSubscribers || !req.res) return undefined
  return { req, res: req.res, route, did, serviceId }
}

/**
 * Throws if `err` is this PDS's own limit on requests to the AppView turning
 * a request away, and does nothing for any other error. The request was never
 * sent, so it is answered like any other rate limit, with a `Retry-After`
 * header on `res`, so that clients back off, instead of as an upstream
 * failure.
 *
 * The proxy paths get here through {@link handleUpstreamRequestError}. A
 * handler that calls the AppView itself, with `ctx.bskyAppView.client`, must
 * call this on a failure it would otherwise pass on.
 */
export function throwIfLimitExceeded(
  res: ServerResponse | undefined,
  err: unknown,
): void {
  const exceeded = limitExceeded(err)
  if (!exceeded) return

  res?.setHeader('Retry-After', retryAfterSeconds(exceeded.retryAfterMs))
  res?.appendHeader('Access-Control-Expose-Headers', 'Retry-After')
  throw new XRPCServerError(
    ResponseType.RateLimitExceeded,
    'Too many requests to the upstream service',
    undefined,
    { cause: err },
  )
}

function limitExceeded(err: unknown): ProxyLimitExceededError | undefined {
  if (err instanceof ProxyLimitExceededError) return err
  // The lex client wraps whatever its fetch threw in an error of its own.
  if (err instanceof Error && err.cause instanceof ProxyLimitExceededError) {
    return err.cause
  }
  return undefined
}

const RETRY_AFTER_JITTER_SECONDS = 5

/**
 * The Retry-After value for a request turned away by the proxy limiter: the
 * time the queue needs to drain plus a random 0 to 5 seconds. Without the
 * random part every client turned away in the same moment would come back in
 * the same moment, and the surge that filled the queue would repeat.
 */
export function retryAfterSeconds(
  retryAfterMs: number,
  random: () => number = Math.random,
): number {
  const jitter = Math.floor(random() * (RETRY_AFTER_JITTER_SECONDS + 1))
  return Math.ceil(retryAfterMs / 1e3) + jitter
}

function isPinoHttpRequest(req: Request): req is Request & {
  log: { error: (obj: unknown, msg: string) => void }
} {
  return typeof (req as { log?: any }).log?.error === 'function'
}

// Request parsing/forwarding
// -------------------

export function isJsonContentType(contentType?: string): boolean | undefined {
  if (!contentType) return undefined
  return /application\/(?:\w+\+)?json/i.test(contentType)
}

async function tryParsingError(
  headers: IncomingHttpHeaders,
  readable: Readable,
  maxSize: number,
): Promise<{ error?: string; message?: string }> {
  if (isJsonContentType(headers['content-type']) === false) {
    // We don't known how to parse non JSON content types so we can discard the
    // whole response.

    // Since we don't care about the response, we would normally just destroy
    // the stream. However, if the underlying HTTP connection is an HTTP/1.1
    // connection, this also destroys the underlying (keep-alive) TCP socket. In
    // order to avoid destroying the TCP socket, while avoiding the cost of
    // consuming too much IO, we give it a chance to finish first.

    // @NOTE we need to listen (and ignore) "error" events, otherwise the
    // process could crash (since we drain the stream asynchronously here). This
    // is performed through the "finished" call below.

    const to = setTimeout(() => {
      readable.destroy()
    }, 100)
    finished(readable, (_err) => {
      clearTimeout(to)
    })
    readable.resume()

    return {}
  }

  try {
    const buffer = await bufferUpstreamResponse(
      readable,
      headers['content-encoding'],
      maxSize,
    )

    const errInfo: unknown = JSON.parse(buffer.toString('utf8'))
    return {
      error: safeString(errInfo?.['error']),
      message: safeString(errInfo?.['message']),
    }
  } catch (err) {
    // Failed to read, decode, buffer or parse. No big deal.
    return {}
  }
}

async function bufferUpstreamResponse(
  readable: Readable,
  contentEncoding: string | string[] | undefined,
  maxSize: number,
): Promise<Buffer> {
  try {
    // @NOTE maxResponseSize bounds the wire stream that undici reads, and
    // decoding it can yield a much larger buffer, so the decoded stream needs
    // its own bound. `createDecoders` applies it even when there is no
    // content-encoding, so that an identity-encoded body is bounded too.
    return await streamToNodeBuffer(
      pipeline(
        [
          readable,
          ...createDecoders(contentEncoding, {
            maxSize,
            maxSizeError: () => new TypeError('upstream response too large'),
          }),
        ],
        () => {},
      ) as Duplex,
    )
  } catch (err) {
    if (!readable.destroyed) readable.destroy()

    throw new XRPCServerError(
      ResponseType.UpstreamFailure,
      err instanceof TypeError ? err.message : 'unable to decode request body',
      undefined,
      { cause: err },
    )
  }
}

export async function asPipeThroughBuffer(
  input: HandlerPipeThroughStream,
  maxSize: number,
): Promise<HandlerPipeThroughBuffer> {
  return {
    buffer: await bufferUpstreamResponse(
      input.stream,
      input.headers?.['content-encoding'],
      maxSize,
    ),
    headers: omit(input.headers, ['content-encoding', 'content-length']),
    encoding: input.encoding,
  }
}

// Response parsing/forwarding
// -------------------

const RES_HEADERS_TO_FORWARD = [
  'atproto-repo-rev',
  'atproto-content-labelers',
  'retry-after',
]

function* responseHeaders(
  headers: IncomingHttpHeaders,
  includeContentHeaders = true,
): Generator<[string, string]> {
  if (includeContentHeaders) {
    const length = headers['content-length']
    if (length) yield ['content-length', length]

    const encoding = headers['content-encoding']
    if (encoding) yield ['content-encoding', encoding]

    const type = headers['content-type']
    if (type) yield ['content-type', type]

    const language = headers['content-language']
    if (language) yield ['content-language', language]
  }

  for (let i = 0; i < RES_HEADERS_TO_FORWARD.length; i++) {
    const name = RES_HEADERS_TO_FORWARD[i]
    const val = headers[name]

    if (val != null) {
      const value: string = Array.isArray(val) ? val.join(',') : val
      yield [name, value]
    }
  }
}

// Utils
// -------------------

/**
 * Performs lexicon method matching on a set of methods,
 * taking into account that they are treated case-insensitively.
 */
export class LxmSet {
  private inner: Set<string>
  constructor(items: Iterable<string>) {
    this.inner = new Set(Array.from(items, normalizeLxm))
  }
  has(lxm: string) {
    return this.inner.has(normalizeLxm(lxm))
  }
}

/** Matches methods within a namespace, case-insensitively. */
export class LxmPrefix {
  private readonly prefix: string
  constructor(namespace: string) {
    this.prefix = `${normalizeLxm(namespace)}.`
  }
  has(lxm: string): boolean {
    return normalizeLxm(lxm).startsWith(this.prefix)
  }
}

export function normalizeLxm(lxm: string) {
  return lxm.toLowerCase()
}

/** Whether a method requires full access or a privileged app password. */
export function isPrivilegedMethod(lxm: string): boolean {
  return CHAT_PRIVILEGED_METHODS.has(lxm) || LOCAL_PRIVILEGED_METHODS.has(lxm)
}

const CHAT_PRIVILEGED_METHODS = new LxmPrefix('chat.bsky')
const LOCAL_PRIVILEGED_METHODS = new LxmSet([
  com.atproto.server.createAccount.$lxm,
])

/** Whether a method is reserved for direct account-management requests. */
export function isProtectedMethod(lxm: string): boolean {
  return PROTECTED_METHODS.has(lxm)
}

// These endpoints are related to account management and must be used directly,
// not proxied or service-authed. Service auth may be utilized between PDS and
// entryway for these methods.
const PROTECTED_METHODS = new LxmSet([
  com.atproto.admin.sendEmail.$lxm,
  com.atproto.identity.requestPlcOperationSignature.$lxm,
  com.atproto.identity.signPlcOperation.$lxm,
  com.atproto.identity.updateHandle.$lxm,
  com.atproto.server.activateAccount.$lxm,
  com.atproto.server.confirmEmail.$lxm,
  com.atproto.server.createAppPassword.$lxm,
  com.atproto.server.deactivateAccount.$lxm,
  com.atproto.server.getAccountInviteCodes.$lxm,
  com.atproto.server.getSession.$lxm,
  com.atproto.server.listAppPasswords.$lxm,
  com.atproto.server.requestAccountDelete.$lxm,
  com.atproto.server.requestEmailConfirmation.$lxm,
  com.atproto.server.requestEmailUpdate.$lxm,
  com.atproto.server.revokeAppPassword.$lxm,
  com.atproto.server.updateEmail.$lxm,
])

const defaultService = (
  ctx: AppContext,
  nsid: string,
): {
  serviceId: string
  serviceInfo: { url: string; did: string } | null
} => {
  if (CHAT_PRIVILEGED_METHODS.has(nsid) && ctx.cfg.bskyChat) {
    return {
      serviceId: 'bsky_chat',
      serviceInfo: ctx.cfg.bskyChat,
    }
  }

  switch (nsid) {
    case tools.ozone.inbox.appealActionedSubject.$lxm:
    case tools.ozone.communication.createTemplate.$lxm:
    case tools.ozone.communication.deleteTemplate.$lxm:
    case tools.ozone.communication.listTemplates.$lxm:
    case tools.ozone.communication.updateTemplate.$lxm:
    case tools.ozone.moderation.cancelScheduledActions.$lxm:
    case tools.ozone.moderation.emitEvent.$lxm:
    case tools.ozone.moderation.emitEvents.$lxm:
    case tools.ozone.moderation.getAccountTimeline.$lxm:
    case tools.ozone.moderation.getEvent.$lxm:
    case tools.ozone.moderation.getRecord.$lxm:
    case tools.ozone.moderation.getRepo.$lxm:
    case tools.ozone.moderation.listScheduledActions.$lxm:
    case tools.ozone.moderation.queryEvents.$lxm:
    case tools.ozone.moderation.queryStatuses.$lxm:
    case tools.ozone.moderation.scheduleAction.$lxm:
    case tools.ozone.moderation.searchRepos.$lxm:
    case tools.ozone.safelink.addRule.$lxm:
    case tools.ozone.safelink.queryEvents.$lxm:
    case tools.ozone.safelink.queryRules.$lxm:
    case tools.ozone.safelink.removeRule.$lxm:
    case tools.ozone.safelink.syncSource.$lxm:
    case tools.ozone.safelink.updateRule.$lxm:
    case tools.ozone.team.addMember.$lxm:
    case tools.ozone.team.deleteMember.$lxm:
    case tools.ozone.team.listMembers.$lxm:
    case tools.ozone.team.updateMember.$lxm:
    case tools.ozone.verification.grantVerifications.$lxm:
    case tools.ozone.verification.listVerifications.$lxm:
    case tools.ozone.verification.revokeVerifications.$lxm:
      return {
        serviceId: 'atproto_labeler',
        serviceInfo: ctx.cfg.modService,
      }
    case com.atproto.moderation.createReport.$lxm:
      return {
        serviceId: 'atproto_labeler',
        serviceInfo: ctx.cfg.reportService,
      }
    default:
      return {
        serviceId: 'bsky_appview',
        serviceInfo: ctx.cfg.bskyAppView,
      }
  }
}

const safeString = (str: unknown): string | undefined => {
  return typeof str === 'string' ? str : undefined
}

function logResponseError(this: ServerResponse, err: unknown): void {
  httpLogger.warn({ err }, 'error forwarding upstream response')
}

export class PipethroughUpstreamError extends XRPCServerError {
  constructor(
    readonly upstream: {
      statusCode: number
      headers: IncomingHttpHeaders
    },
    payload: { message?: string; error?: string },
    options?: ErrorOptions,
  ) {
    const status =
      upstream.statusCode === 500
        ? ResponseType.UpstreamFailure
        : upstream.statusCode

    super(status, payload.message, payload.error, options)
  }

  get headers(): Record<string, string> {
    return Object.fromEntries(responseHeaders(this.upstream.headers, false))
  }

  get error() {
    return this.customErrorName ?? this.typeName
  }
}
