const XRPC_PREFIX_LENGTH = 6 // "/xrpc/".length
const SHORTEST_CONCEIVABLE_NSID_LENGTH = 5 // "a.b.c"
const SHORTEST_CONCEIVABLE_XRPC_PATH_LENGTH =
  XRPC_PREFIX_LENGTH + SHORTEST_CONCEIVABLE_NSID_LENGTH

// @NOTE Hand-rolled (rather than using URL/split), and reading the characters
// in place, because this runs on every instrumented request.

/**
 * The position of the last character of the XRPC method (NSID) of a URL path,
 * or -1 if it isn't an XRPC path. The NSID starts at
 * {@link XRPC_PREFIX_LENGTH}.
 */
function getXrpcMethodNameEnd(url: string): number {
  if (
    // Ordered by likelihood of failure
    url.length < SHORTEST_CONCEIVABLE_XRPC_PATH_LENGTH ||
    url.charCodeAt(5) !== 0x2f /* '/' */ ||
    url.charCodeAt(4) !== 0x63 /* 'c' */ ||
    url.charCodeAt(3) !== 0x70 /* 'p' */ ||
    url.charCodeAt(2) !== 0x72 /* 'r' */ ||
    url.charCodeAt(1) !== 0x78 /* 'x' */ ||
    url.charCodeAt(0) !== 0x2f /* '/' */
  ) {
    return -1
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
    return -1
  }

  const queryIndex = url.indexOf('?', firstMethodCharPos + 1) // nextChar was already searched for a "?" right above, so we can skip that char

  let lastMethodCharPos = queryIndex === -1 ? url.length - 1 : queryIndex - 1

  // Ignore the trailing slash, if there is one
  if (url.charCodeAt(lastMethodCharPos) === 0x2f /* '/' */) {
    lastMethodCharPos--
  }

  if (lastMethodCharPos + 1 < SHORTEST_CONCEIVABLE_XRPC_PATH_LENGTH) {
    return -1
  }

  // Make sure there is no other slash in the path
  if (url.lastIndexOf('/', lastMethodCharPos) !== firstMethodCharPos - 1) {
    return -1
  }

  // Require at least one dot, and not as the last character
  const lastDotPos = url.lastIndexOf('.', lastMethodCharPos)
  if (lastDotPos === -1 || lastDotPos === lastMethodCharPos) {
    return -1
  }

  return lastMethodCharPos
}

/** Whether a URL path is that of an XRPC method (`/xrpc/<nsid>`). */
export function isXrpcMethodUrl(url: unknown): boolean {
  return typeof url === 'string' && getXrpcMethodNameEnd(url) !== -1
}
