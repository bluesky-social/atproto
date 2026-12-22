import { isEndUserDevice } from './env.js'
import type { Fetch, FetchContext } from './fetch.js'

export type GetSafeFetchOptions<C = FetchContext> = {
  /**
   * A standard fetch method to use for network requests. This will be used as
   * default {@link GetSafeFetchOptions.safeFetch}, in environments where a safe
   * fetch is *not* required.
   *
   * @default globalThis.fetch
   */
  fetch?: Fetch<C>

  /**
   * A fetch method that is safe to use with the origins users choose (i.e.
   * with SSRF protection). Defaults to {@link GetSafeFetchOptions.fetch} on the
   * device of the end user, and is required elsewhere. Pass `globalThis.fetch`
   * to opt out of SSRF protection explicitly.
   */
  safeFetch?: Fetch<C>
}

/**
 * Utility function that allows requiring an explicit safe fetch method
 * depending on the environment. On the device of the end user (in a browser or
 * a React Native app), it defaults to the standard fetch method, without
 * requiring a safe fetch.
 *
 * @throws {TypeError} elsewhere (e.g. on a server), when no `safeFetch` is
 * given. Any fetch given explicitly is used as is, `globalThis.fetch` included.
 */
export function getSafeFetch<C = FetchContext>({
  fetch = globalThis.fetch,
  safeFetch,
}: GetSafeFetchOptions<C> = {}): Fetch<C> {
  if (safeFetch != null) return safeFetch

  // In order to ensure safe fetch usage wherever a fetch method would be used
  // with unsafe -- typically user-provided -- origins, the standard fetch
  // method is only used by default where requests can't reach a private
  // network of a service.
  if (isEndUserDevice) return fetch

  throw new TypeError('safeFetch is required in this environment')
}
