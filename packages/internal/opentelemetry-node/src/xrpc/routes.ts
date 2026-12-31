import type { IncomingMessage, ServerResponse } from 'node:http'
import { type Span, context } from '@opentelemetry/api'
import { RPCType, getRPCMetadata } from '@opentelemetry/core'
import { isXrpcMethodUrl } from './url.js'
import { isServerResponse } from './utils.js'

/**
 * The "http.route" of the XRPC requests that no registered method served (e.g.
 * served by the catchall, or CORS preflights). The same as the catchall's
 * express route, so that it doesn't matter which of the two sets it.
 */
export const GENERIC_XRPC_ROUTE = '/xrpc/:nsid'

/** The "http.route" of the health checks of XRPC services. */
export const HEALTH_XRPC_ROUTE = '/xrpc/_health'

/**
 * The generic "http.route" of a request to an XRPC path:
 * {@link HEALTH_XRPC_ROUTE} or {@link GENERIC_XRPC_ROUTE}, or `undefined` for
 * any other path.
 */
export function getGenericXrpcRoute(url: unknown): string | undefined {
  if (typeof url !== 'string') return undefined
  if (isHealthXrpcUrl(url)) return HEALTH_XRPC_ROUTE
  return isXrpcMethodUrl(url) ? GENERIC_XRPC_ROUTE : undefined
}

/**
 * Whether a URL path is {@link HEALTH_XRPC_ROUTE}, possibly with a trailing
 * slash and a query.
 */
function isHealthXrpcUrl(url: string): boolean {
  if (!url.startsWith(HEALTH_XRPC_ROUTE)) return false

  let pos = HEALTH_XRPC_ROUTE.length
  if (pos === url.length) return true

  // Allow a trailing slash
  if (url.charCodeAt(pos) === 0x2f /* '/' */) pos++
  if (pos === url.length) return true

  // Allow a query string
  return url.charCodeAt(pos) === 0x3f /* '?' */
}

/**
 * A `responseHook` of the HTTP instrumentation, which gives the XRPC requests
 * nothing gave an XRPC route their generic "http.route" (see
 * {@link getGenericXrpcRoute}). The HTTP instrumentation names their spans
 * after it, and reports it on its server metrics.
 *
 * @note Routes under "/xrpc/" are kept: XRPC-aware instrumentations (e.g. the
 * XrpcServerInstrumentation) set those of the requests they know better before
 * this, and express sets those of its routes (e.g. the xrpc-server catchall's,
 * which is the generic route). Any other (e.g. "/", which the express
 * instrumentation can leave for the requests that only went through
 * middlewares) is replaced.
 */
export function setGenericXrpcRoute(
  _span: Span,
  response: IncomingMessage | ServerResponse,
): void {
  if (!isServerResponse(response)) return

  const rpcMetadata = getRPCMetadata(context.active())
  if (rpcMetadata?.type !== RPCType.HTTP) return

  const route = getGenericXrpcRoute(response.req.url)
  if (!route) return

  // @NOTE On close, not now: the express instrumentation overwrites the route
  // on every layer it enters. The HTTP instrumentation adds its own "close"
  // listener right after calling this hook, and reads the route from it.
  response.once('close', () => {
    if (!rpcMetadata.route?.startsWith('/xrpc/')) rpcMetadata.route = route
  })
}
