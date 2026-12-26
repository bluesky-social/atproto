import type { UrlPolicyReason } from '@atproto-labs/fetch'
import type { DispatchOptions } from './dispatch-handler.js'

/**
 * Judges the origin of a request before any connection is made.
 *
 * @note The {@link URL} it receives carries the dispatched **origin** only: its
 * path and query are always empty. The dispatcher cannot report them soundly
 * (see {@link urlCheckInterceptor}), so a policy must not depend on them.
 */
export type UrlCheck = (url: URL) => UrlPolicyReason | undefined

/**
 * Vetoes a dispatch whose url violates the policy, before any connection is
 * made. Because `fetch()` re-dispatches through the same dispatcher for each
 * redirect hop, this observes the whole chain.
 *
 * It reads the request options only, and passes the handler on as it is, so it
 * works with the handler API of every undici major.
 */
export function urlCheckInterceptor(checkUrl: UrlCheck) {
  return <H>(dispatch: (opts: DispatchOptions, handler: H) => boolean) =>
    (opts: DispatchOptions, handler: H): boolean => {
      // @NOTE The origin alone, never resolved against `opts.path`. Every
      // check in the policy judges origin-level properties, so the path adds
      // nothing — and letting it participate is unsound: a pathname beginning
      // with `//` is protocol-relative, so `new URL(path, origin)` discards the
      // origin and yields a url describing the *path's* host rather than the
      // host that is about to be dialed.
      const url = new URL(String(opts.origin))

      const reason = checkUrl(url)
      if (reason) {
        // @NOTE The origin, not the full url, in the message: paths and query
        // strings may carry tokens that should not reach a log.
        //
        // @NOTE A plain Error rather than a FetchError: the caller's Request is
        // not available at this layer, and `fetch()` wraps whatever is thrown
        // here in `TypeError: fetch failed` regardless. Because the cause
        // carries no status code, consumers resolve it to a non-exposed 500,
        // so the reason stays available for logs without reaching a
        // downstream client.
        throw new Error(`Blocked by url policy (${url.origin}): ${reason}`)
      }

      return dispatch(opts, handler)
    }
}
