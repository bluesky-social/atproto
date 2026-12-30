import {
  type Fetch,
  type FetchContext,
  FetchRequestError,
  asRequest,
  cancelBody,
  extractUrl,
} from '@atproto-labs/fetch'
import type { Dispatcher } from './safe-dispatcher.js'
import { compareVersions, parseVersion } from './util.js'

/**
 * A `fetch()` that sends every request it issues, including every redirect
 * hop, through `dispatcher`. A request that names a dispatcher of its own is
 * refused: it would escape the checks and limits of `dispatcher`.
 *
 * The returned function does not own `dispatcher`: whoever built it destroys
 * it.
 *
 * @param dispatcher - One of {@link buildSafeDispatcher}: Node.js' global
 * `fetch()` only works with a dispatcher of the undici major it bundles.
 * @param fetch - Defaults to the global `fetch()`. Not undici's own: mixing
 * its `Request`, `Response` and `Headers` classes with the global ones does
 * not reliably work. It must send its `http:` and `https:` requests through
 * the `dispatcher` of its `RequestInit`: the response to a request that did
 * not go through it is refused, as the request escaped the checks and limits
 * of `dispatcher`.
 *
 * @note The refusal comes once `fetch` answers: a `fetch` that ignores the
 * `dispatcher` has already sent the request. It keeps the response from its
 * caller, and makes such a `fetch` fail every request it is used for.
 *
 * @note This helper is unable to verify that the provided dispatcher matches
 * the bundled undici version. It assumes that the caller provides a compatible
 * dispatcher.
 */
export function createDispatcherFetch<C = FetchContext>(
  dispatcher: Dispatcher,
  fetch: Fetch<C> = globalThis.fetch,
): Fetch<C> {
  // @NOTE we parse here instead of top-level to allow version mocking in tests.
  const bundledUndiciVersion = parseVersion(process.versions.undici)

  // https://github.com/nodejs/undici/pull/2928
  if (
    !bundledUndiciVersion ||
    compareVersions(bundledUndiciVersion, [6, 11, 1]) < 0
  ) {
    throw new Error('@atproto-labs/fetch-node requires undici 6.11.1+')
  }

  return async function dispatcherFetch(input, init): Promise<Response> {
    const { protocol } = extractUrl(input)

    // Only handle http and https protocols through the dispatcher. Other
    // protocols are passed through directly.
    if (protocol !== 'http:' && protocol !== 'https:') {
      return fetch.call(this, input, init)
    }

    if (init != null && 'dispatcher' in init && init.dispatcher != null) {
      const request = asRequest(input, init)
      await cancelBody(request)
      const cause = new FetchRequestError(
        request,
        500,
        'A request cannot name a dispatcher of its own',
      )
      // @NOTE Use Whatwg style errors so that the error is similar whether
      // caused by this line of an error caused by the lookup function
      throw new TypeError('fetch failed', { cause })
    }

    let dispatched = false

    const response = await fetch.call(this, input, {
      ...init,
      // @ts-expect-error undici-types (from @types/node) types this as a full
      // Dispatcher, but `fetch()` only calls the `dispatch()` method of its
      // dispatcher.
      dispatcher: {
        dispatch: (opts, handler) => {
          dispatched = true
          return dispatcher.dispatch(opts, handler)
        },
      },
    })

    if (!dispatched) {
      await cancelBody(response)
      const cause = new FetchRequestError(
        asRequest(input, init),
        500,
        'The fetch function did not send the request through its dispatcher',
      )
      throw new TypeError('fetch failed', { cause })
    }

    return response
  }
}
