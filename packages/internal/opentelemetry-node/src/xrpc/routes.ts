import type { IncomingMessage } from 'node:http'
import { extractUrlXrpcMethodName } from './url.js'

/**
 * The express route of the requests served by the `@atproto/xrpc-server`
 * catchall (which the PDS uses to proxy requests).
 */
export const XRPC_CATCHALL_ROUTE = '/xrpc/:nsid'

/**
 * The "http.route" of the XRPC requests that were not routed to a method (e.g.
 * served by the catchall). Braces can't appear in an NSID, so this can't
 * collide with a method.
 */
export const UNKNOWN_XRPC_ROUTE = '/xrpc/{unknown}'

/** The "http.route" of CORS preflight (OPTIONS) requests to XRPC paths. */
export const PREFLIGHT_XRPC_ROUTE = '/xrpc/{preflight}'

/**
 * The "http.route" reported on the HTTP server metrics for an XRPC request:
 * the method it was routed to (`/xrpc/<nsid>`), or
 * {@link UNKNOWN_XRPC_ROUTE} / {@link PREFLIGHT_XRPC_ROUTE}.
 *
 * @note The method is read from the route express matched (`req.route`),
 * which `@atproto/xrpc-server` registers as "/xrpc/<nsid>" for each of its
 * methods. So the methods a service registers bound the cardinality, whatever
 * NSIDs clients make up. The catchall's route has no NSID.
 */
export function getXrpcRoute(req: IncomingMessage): string {
  if (req.method === 'OPTIONS') return PREFLIGHT_XRPC_ROUTE
  const { route } = req as { route?: { path?: unknown } }
  const lxm = extractUrlXrpcMethodName(route?.path)
  return lxm ? `/xrpc/${lxm}` : UNKNOWN_XRPC_ROUTE
}
