const XRPC_PREFIX_LENGTH = 6 // "/xrpc/".length
const SHORTEST_CONCEIVABLE_NSID_LENGTH = 5 // "a.b.c"
const SHORTEST_CONCEIVABLE_XRPC_PATH_LENGTH =
  XRPC_PREFIX_LENGTH + SHORTEST_CONCEIVABLE_NSID_LENGTH

/**
 * The XRPC method (NSID) of a URL path, normalized (its authority lowercased),
 * or `undefined` if it isn't an XRPC path.
 *
 * @note Hand-rolled (rather than using URL/split) because this runs on every
 * instrumented request.
 */
export function extractUrlXrpcMethodName(url: unknown): string | undefined {
  if (typeof url !== 'string') {
    return undefined
  }

  if (
    // Ordered by likelihood of failure
    url.length < SHORTEST_CONCEIVABLE_XRPC_PATH_LENGTH ||
    url[5] !== '/' ||
    url[4] !== 'c' ||
    url[3] !== 'p' ||
    url[2] !== 'r' ||
    url[1] !== 'x' ||
    url[0] !== '/'
  ) {
    return undefined
  }

  const firstMethodCharPos = XRPC_PREFIX_LENGTH

  // Characters that can never open an NSID (note "_" skips "/xrpc/_health")
  const nextChar = url.charCodeAt(firstMethodCharPos)
  if (
    nextChar === 0x2e /* '.' */ ||
    nextChar === 0x2f /* '/' */ ||
    nextChar === 0x3f /* '?' */ ||
    nextChar === 0x5f /* '_' */
  ) {
    return undefined
  }

  const queryIndex = url.indexOf('?', firstMethodCharPos + 1) // nextChar was already searched for a "?" right above, so we can skip that char

  let lastMethodCharPos = queryIndex === -1 ? url.length - 1 : queryIndex - 1

  // Ignore the trailing slash, if there is one
  if (url.charCodeAt(lastMethodCharPos) === 0x2f /* '/' */) {
    lastMethodCharPos--
  }

  if (lastMethodCharPos + 1 < SHORTEST_CONCEIVABLE_XRPC_PATH_LENGTH) {
    return undefined
  }

  // Make sure there is no other slash in the path
  if (url.lastIndexOf('/', lastMethodCharPos) !== firstMethodCharPos - 1) {
    return undefined
  }

  // Require at least one dot, and not as the last character
  const lastDotPos = url.lastIndexOf('.', lastMethodCharPos)
  if (lastDotPos === -1 || lastDotPos === lastMethodCharPos) {
    return undefined
  }

  // @NOTE Only the domain authority is case-insensitive; the trailing name
  // segment is not, so it must be preserved as-is to avoid conflating
  // distinct NSIDs.
  return `${url.substring(firstMethodCharPos, lastDotPos).toLowerCase()}${url.substring(lastDotPos, lastMethodCharPos + 1)}`
}
