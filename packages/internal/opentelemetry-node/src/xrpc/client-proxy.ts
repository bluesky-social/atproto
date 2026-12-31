import type { Span } from '@opentelemetry/api'
import { ATTR_XRPC_PROXY } from '../conventions.js'

/** The headers of a request, as undici publishes them on its channels */
export type UndiciRequestHeaders = string | (string | string[])[]

/**
 * A `requestHook` of the undici instrumentation, which sets the
 * `atproto-proxy` header of the requests that send one as their `xrpc.proxy`.
 *
 * @note From the header actually sent, so whatever the client that added it
 * (e.g. `withProxy()` of the `Agent` of `@atproto/api`, the `service` option of
 * `@atproto/lex-client`, or a fetch handler of its own).
 */
export function setXrpcProxyAttribute(
  span: Span,
  request: { headers: UndiciRequestHeaders },
): void {
  const proxy = getRequestHeader(request.headers, 'atproto-proxy')
  if (proxy) span.setAttribute(ATTR_XRPC_PROXY, proxy)
}

/**
 * The value of a header of a request, from its headers as undici publishes
 * them, whatever the case of its name (`fetch()` keeps the case it was given),
 * or `undefined` if it has none.
 *
 * @note Node.js's `fetch()` and undici from v6 publish name/value pairs
 * flattened into an array (`[name, value, …]`). The raw header block that
 * earlier versions publish is not read.
 */
export function getRequestHeader(
  headers: UndiciRequestHeaders,
  lowerCaseName: string,
): string | undefined {
  if (!Array.isArray(headers)) return undefined

  // @NOTE Runs on every request: names of another length are not lowercased
  for (let i = 0; i + 1 < headers.length; i += 2) {
    const name = headers[i]
    if (
      typeof name === 'string' &&
      name.length === lowerCaseName.length &&
      name.toLowerCase() === lowerCaseName
    ) {
      const value = headers[i + 1]
      return Array.isArray(value) ? value.join(', ') : value
    }
  }
  return undefined
}
