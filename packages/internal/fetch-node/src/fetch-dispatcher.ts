import {
  type Fetch,
  type FetchContext,
  FetchRequestError,
  asRequest,
  cancelBody,
  extractUrl,
} from '@atproto-labs/fetch'
import {
  type DispatchLegacyHandler,
  LegacyToControllerHandler,
} from './interceptors/legacy-handler.js'
import type { Dispatcher } from './safe-dispatcher.js'
import { compareVersions, identity, parseVersion } from './util.js'

/**
 * A `fetch()` that sends every request it issues, including every redirect
 * hop, through `dispatcher`. A request that names a dispatcher of its own is
 * refused: it would escape the checks and limits of `dispatcher`.
 *
 * The returned function does not own `dispatcher`: whoever built it destroys
 * it.
 *
 * @param dispatcher - An undici 8 dispatcher, such as one of
 * {@link buildSafeDispatcher}. The `fetch()` of Node.js 22 and 24 (undici 6
 * and 7) passes its dispatcher handlers of an older API, which undici 8 no
 * longer accepts: they are translated to the controller API of undici 8.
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
 * @throws {Error} if the undici that Node.js bundles is older than 6.11.1, or
 * newer than undici 8, whose `fetch()` may pass handlers of another API.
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

  // @NOTE The handler API of a dispatcher may change between undici majors:
  // a major that this package does not know is refused, rather than assumed
  // compatible.
  const wrapHandler:
    undefined | ((handler: any) => Dispatcher.DispatchHandler) =
    bundledUndiciVersion[0] === 6 || bundledUndiciVersion[0] === 7
      ? (handler: DispatchLegacyHandler) =>
          new LegacyToControllerHandler(handler)
      : bundledUndiciVersion[0] === 8
        ? identity
        : undefined

  if (!wrapHandler) {
    throw new Error(
      `The undici version bundled with this Node.js release (${process.versions.undici}) is not supported. Please upgrade @atproto-labs/fetch-node, or use Node.js 22, 24 or 26.`,
    )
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
          return dispatcher.dispatch(
            // @ts-expect-error The undici-types of @types/node and undici 8
            // type the FormData of `opts.body` differently. `fetch()` never
            // passes a FormData: it sends a null or async iterable body, and
            // options undici 8 accepts.
            opts,
            wrapHandler(handler),
          )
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
