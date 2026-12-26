import type {
  IncomingHttpHeaders,
  IncomingMessage,
  ServerResponse,
} from 'node:http'
import { type Readable, finished } from 'node:stream'
import type { Request } from 'express'
import type { Logger } from 'pino'
import {
  type CreateDecodersOptions,
  decodeStream,
  getServiceEndpoint,
  streamToNodeBuffer,
} from '@atproto/common'
import type { RpcPermissionMatch } from '@atproto/oauth-scopes'
import {
  type CatchallHandler,
  type HandlerPipeThroughStream,
  InternalServerError,
  InvalidRequestError,
  ResponseType,
  XRPCError as XRPCServerError,
  type XRPCErrorOptions as XRPCServerErrorOptions,
  excludeErrorResult,
  parseReqNsid,
} from '@atproto/xrpc-server'
import {
  type Dispatcher,
  type RequestLimiterOptions,
  buildSafeDispatcher,
} from '@atproto-labs/fetch-node'
import { buildProxiedContentEncoding } from '@atproto-labs/xrpc-utils'
import { AuthScope, isAccessPrivileged } from './auth-scope.js'
import type { ProxyConfig } from './config/config.js'
import type { AppContext } from './context.js'
import { com, tools } from './lexicons/index.js'
import { httpLogger } from './logger.js'

export const MAX_RESPONSE_CODINGS = 5

export type BuildProxyAgentOptions = ProxyConfig & {
  limiter?: RequestLimiterOptions
}

export function buildProxyAgent(options: BuildProxyAgentOptions): Dispatcher {
  return buildSafeDispatcher({
    allowH2: options.allowHTTP2,
    headersTimeout: options.headersTimeout,
    // @NOTE This only applies to the response body, not the decoded content.
    maxResponseSize: options.maxResponseSize,
    bodyTimeout: options.bodyTimeout,
    // Hostnames come from DID documents, so whoever controls one picks the
    // nameservers that answer: the default `dns.Resolver` lookup keeps
    // unresponsive ones off libuv's threadpool.
    // With it: https only, to unicast addresses, on any port. Without it (the
    // operator's own services), no url policy at all.
    ssrfProtection: options.disableSsrfProtection !== true,
    allowCustomPort: true,
    forbiddenDomainNames: options.disableSsrfProtection ? [] : undefined,
    useSystemDnsLookup: options.useSystemDnsLookup,
    limiter: options?.limiter,
    // A retried attempt counts against the limit like any other request on
    // the wire.
    retry:
      options.maxRetries > 0
        ? {
            maxRetries: options.maxRetries,
            methods: ['GET', 'HEAD'],
            statusCodes: [], // Only retry on socket errors
          }
        : undefined,
  })
}

export const proxyHandler = (ctx: AppContext): CatchallHandler => {
  const performAuth = ctx.authVerifier.authorization<RpcPermissionMatch>({
    authorize: (permissions, { params }) => permissions.assertRpc(params),
  })
  const authTakendown = ctx.authVerifier.authorization<RpcPermissionMatch>({
    additional: [AuthScope.Takendown],
    authorize: (permissions, { params }) => permissions.assertRpc(params),
  })

  return async (req, res, next) => {
    // /!\ Hot path
    try {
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
        dispatcher = ctx.proxyAgent,
        timeout,
      } = await parseProxyInfo(ctx, req, lxm)
      // Phase 1 of service auth updates: the scope check sees the combined
      // did#serviceId form (so OAuth callers' rpc:?aud=did#service scopes
      // match), while the outbound service-auth JWT keeps bare-DID aud
      // regardless of session type.
      const scopeAud = `${did}#${serviceId}`
      const tokenAud = did

      const authResult = await (
        lxm.startsWith('tools.ozone.inbox.') ? authTakendown : performAuth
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

      const token = await ctx.serviceAuthJwt(credentials.did, tokenAud, lxm)

      // Whether the upstream response is being written to `res`.
      let piping = false

      dispatcher.stream(
        {
          origin,
          method: req.method,
          path: req.originalUrl,
          body,
          signal: timeout ? AbortSignal.timeout(timeout) : undefined,
          headers: {
            authorization: `Bearer ${token}`,

            'accept-encoding': req.headers['accept-encoding'] || 'identity',
            'accept-language': req.headers['accept-language'],

            'content-type': body && req.headers['content-type'],
            'content-encoding': body && req.headers['content-encoding'],
            'content-length': body && req.headers['content-length'],

            ...getAtprotoPassthroughHeaders(req.headers),
          },
        },
        (upstream) => {
          // Simply pipe down the upstream response to the client response. No
          // need to parse and re-throw into an error that would get logged.

          res.status(
            upstream.statusCode === 500
              ? ResponseType.UpstreamFailure
              : upstream.statusCode,
          )

          for (const [name, val] of contentHeaders(upstream.headers)) {
            res.setHeader(name, val)
          }

          for (const [name, val] of forwardedHeaders(upstream.headers)) {
            res.setHeader(name, val)
          }

          // Note that we should not need to manually handle errors here (e.g.
          // by destroying the response), as the http server should handle them
          // for us.
          res.on('error', logResponseError)

          piping = true

          // Make undici to write the upstream response directly to the
          // downstream http response
          return res
        },
        (err) => {
          // Called with network errors, writable stream errors, or nothing
          // once the writable stream finishes. Once piping, undici destroys
          // `res` on error, so there is no response left to send.
          if (err && !piping) next(upstreamRequestError(err))
        },
      )
    } catch (err) {
      next(err)
    }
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
  req: IncomingMessage,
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
    dispatcher = ctx.proxyAgent,
    timeout,
  } = await parseProxyInfo(ctx, req, lxm)

  const token = options?.iss
    ? await ctx.serviceAuthJwt(
        options.iss,
        options.aud ?? aud,
        options.lxm ?? lxm,
      )
    : undefined

  const upstream = await dispatcher
    .request({
      origin,
      signal: timeout ? AbortSignal.timeout(timeout) : undefined,
      method: req.method,
      path: req.url || '/',
      headers: {
        authorization: token ? `Bearer ${token}` : undefined,

        'accept-language': req.headers['accept-language'],
        // Because we sometimes need to interpret the response (e.g. during
        // read-after-write, see pipethroughReadAfterWrite()), we need to ask the
        // upstream server for an encoding that both the requester and the PDS can
        // understand. Since we might have to do the decoding ourselves, we will
        // use our own preferences (and weight) to negotiate the encoding.
        'accept-encoding': buildProxiedContentEncoding(
          req.headers['accept-encoding'],
          ctx.cfg.proxy.preferCompressed,
        ),

        ...getAtprotoPassthroughHeaders(req.headers),
      },

      // Use a high water mark to buffer more data while performing async
      // operations before this stream is consumed. This is especially useful
      // while processing read-after-write operations.
      highWaterMark: 2 * 65536, // twice the default (64KiB)
    })
    .catch((err: unknown) => {
      throw upstreamRequestError(err)
    })

  if (upstream.statusCode >= 400) {
    throw await PipethroughUpstreamError.fromStream(upstream, {
      maxSize: ctx.cfg.proxy.maxResponseSize,
      maxCodings: MAX_RESPONSE_CODINGS,
    })
  }

  return {
    encoding:
      firstValue(upstream.headers['content-type']) ?? 'application/json',
    headers: Object.fromEntries([
      ...contentHeaders(upstream.headers),
      ...forwardedHeaders(upstream.headers),
    ]),
    stream: upstream.body,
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
    if (name.startsWith('atproto')) {
      // @NOTE when performing service proxying, we do not forward the
      // `atproto-proxy` header itself. Service proxying does not expect other
      // headers that are meant only for the PDS itself (e.g. like
      // `atproto-space-audience`) so we only skip that specific header here.
      if (name === 'atproto-proxy') continue
      result[name] = headers[name]
    } else if (name.startsWith('x-atproto-')) {
      result[name] = headers[name]
    } else if (name.startsWith('x-bsky-')) {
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
   * The dispatcher of a configured, trusted, service (the AppView, the chat
   * service). Any other service goes through `ctx.proxyAgent`.
   */
  dispatcher?: Dispatcher
  /**
   * Maximum time, in milliseconds, for the whole request, so that a service
   * that is not trusted cannot hold the request, and its connection, open by
   * dripping its response.
   */
  timeout?: number
}

export async function parseProxyInfo(
  ctx: AppContext,
  req: IncomingMessage,
  lxm: string,
): Promise<ProxyInfo> {
  // /!\ Hot path

  const proxyToHeader = req.headers['atproto-proxy']
  if (Array.isArray(proxyToHeader)) {
    throw new InvalidRequestError('multiple atproto-proxy headers not allowed')
  }

  if (proxyToHeader) return parseProxyHeader(ctx, proxyToHeader)

  const { serviceId, serviceInfo } = defaultService(ctx, lxm)
  if (serviceInfo) {
    const dispatcher =
      serviceInfo === ctx.cfg.bskyAppView
        ? ctx.appViewProxyAgent
        : serviceInfo === ctx.cfg.bskyChat
          ? ctx.chatProxyAgent
          : undefined
    return {
      ...serviceInfo,
      serviceId,
      dispatcher,
      timeout: dispatcher ? undefined : ctx.cfg.proxy.timeout || undefined,
    }
  }

  throw new InvalidRequestError(`No service configured for ${lxm}`)
}

export const parseProxyHeader = async (
  // Using subset of AppContext for testing purposes
  ctx: Pick<AppContext, 'cfg' | 'idResolver'> &
    Partial<Pick<AppContext, 'appViewProxyAgent' | 'chatProxyAgent'>>,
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
      dispatcher: ctx.appViewProxyAgent,
    }
  }

  if (ctx.cfg.bskyChat && proxyTo === `${ctx.cfg.bskyChat.did}#bsky_chat`) {
    return {
      did,
      url: ctx.cfg.bskyChat.url,
      serviceId,
      dispatcher: ctx.chatProxyAgent,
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
    timeout: ctx.cfg.proxy.timeout || undefined,
  }
}

// Response parsing/forwarding
// -------------------

const UPSTREAM_CONTENT_HEADERS = [
  'content-length',
  'content-encoding',
  'content-type',
  'content-language',
] as const
type UpstreamContentHeader = (typeof UPSTREAM_CONTENT_HEADERS)[number]

function* contentHeaders(
  headers: IncomingHttpHeaders,
): Generator<[name: UpstreamContentHeader, value: string], void, unknown> {
  for (let i = 0; i < UPSTREAM_CONTENT_HEADERS.length; i++) {
    const name = UPSTREAM_CONTENT_HEADERS[i]
    const value = headers[name]
    if (value) yield [name, value]
  }
}

const UPSTREAM_SAFE_HEADERS = [
  // Headers from an upstream response that are safe to send downstream.
  'retry-after',
] as const
type UpstreamSafeHeader = (typeof UPSTREAM_SAFE_HEADERS)[number]

type AtprotoHeaderName = `atproto-${string}`
function isAtprotoHeaderName(name: string): name is AtprotoHeaderName {
  return name.startsWith('atproto-')
}

type ForwardedHeaderName = UpstreamSafeHeader | AtprotoHeaderName
function* forwardedHeaders(
  headers: IncomingHttpHeaders,
): Generator<[name: ForwardedHeaderName, value: string], void, unknown> {
  // Forward all upstream "atproto-*" headers.
  for (const name in headers) {
    if (isAtprotoHeaderName(name)) {
      const val = headers[name]
      if (val) {
        const value: string = Array.isArray(val) ? val.join(',') : val
        yield [name, value]
      }
    }
  }

  for (let i = 0; i < UPSTREAM_SAFE_HEADERS.length; i++) {
    const name = UPSTREAM_SAFE_HEADERS[i]
    const value = headers[name]
    if (value != null) yield [name, value]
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

function ifString<T>(str: T): (T & string) | undefined {
  return typeof str === 'string' ? str : undefined
}

function logResponseError(this: ServerResponse, err: unknown): void {
  requestLogger(this.req).info({ err }, 'error forwarding upstream response')
}

function isPinoHttpRequest(
  req: IncomingMessage,
): req is IncomingMessage & { log: Logger } {
  return typeof (req as { log?: any }).log?.info === 'function'
}

function requestLogger(req: IncomingMessage): Logger {
  return isPinoHttpRequest(req) ? req.log : httpLogger
}

/**
 * The error for a request to the upstream service that failed before any
 * response came back.
 */
function upstreamRequestError(cause: unknown): XRPCServerError {
  return new XRPCServerError(
    ResponseType.UpstreamFailure,
    'Upstream service unreachable',
    undefined,
    { cause },
  )
}

export declare namespace PipethroughUpstreamError {
  export type UpstreamResponse = {
    statusCode: number
    headers: IncomingHttpHeaders
    body?: { message?: string; error?: string }
  }
  export type Options = XRPCServerErrorOptions
  export type FromUpstreamOptions = Options & TryParsingErrorOptions
}

export class PipethroughUpstreamError extends XRPCServerError {
  static async fromStream(
    {
      body: stream,
      headers,
      statusCode,
    }: Omit<PipethroughUpstreamError.UpstreamResponse, 'body'> & {
      body: Readable
    },
    options?: PipethroughUpstreamError.FromUpstreamOptions,
  ): Promise<PipethroughUpstreamError> {
    const body = await tryParsingJsonError(stream, headers, options).catch(
      () => undefined,
    )
    return new PipethroughUpstreamError({ statusCode, headers, body }, options)
  }

  constructor(
    upstream: PipethroughUpstreamError.UpstreamResponse,
    options?: PipethroughUpstreamError.Options,
  ) {
    const status =
      upstream.statusCode === 500
        ? ResponseType.UpstreamFailure
        : upstream.statusCode

    const headers = new Headers([
      ...forwardedHeaders(upstream.headers),
      ...(options?.headers ?? []),
    ])

    super(status, upstream.body?.message, upstream.body?.error, {
      ...options,
      headers,
    })
  }

  get error() {
    return this.customErrorName ?? this.typeName
  }
}

// Request parsing/forwarding
// -------------------

export function isJsonContentType(contentType?: string): boolean | undefined {
  if (!contentType) return undefined
  return /application\/(?:\w+\+)?json/i.test(contentType)
}

type TryParsingErrorOptions = CreateDecodersOptions

async function tryParsingJsonError(
  body: Readable,
  headers: IncomingHttpHeaders,
  options?: TryParsingErrorOptions,
): Promise<undefined | { error?: string; message?: string }> {
  if (isJsonContentType(headers['content-type']) === false) {
    // We don't known how to parse non JSON content types so we can discard the
    // whole response.

    // Since we don't care about the response, we would normally just destroy
    // the stream. However, if the underlying HTTP connection is an HTTP/1.1
    // connection, this might also destroys the underlying (keep-alive) TCP
    // socket. In order to avoid destroying the TCP socket, while avoiding the
    // cost of consuming too much IO, we give it a chance to finish first.

    // @NOTE we need to listen (and ignore) "error" events, otherwise the
    // process could crash (since we drain the stream asynchronously here). This
    // is performed through the "finished" call below.

    const to = setTimeout(() => {
      body.destroy()
    }, 100)
    body.resume()

    return new Promise((resolve, reject) => {
      const cleanup = finished(body, { writable: false }, (err) => {
        clearTimeout(to)
        cleanup()

        if (err) reject(err)
        else resolve(undefined)
      })
    })
  }

  try {
    const stream = decodeStream(body, headers['content-encoding'], options)
    const buffer = await streamToNodeBuffer(stream)

    if (buffer[0] !== 123) return undefined // 123 is the ASCII code for '{'
    const json = buffer.toString('utf8')

    const errInfo = JSON.parse(json) as Record<string, unknown>
    return {
      error: ifString(errInfo?.['error']),
      message: ifString(errInfo?.['message']),
    }
  } catch (err) {
    body.destroy()
    return undefined
  }
}

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}
