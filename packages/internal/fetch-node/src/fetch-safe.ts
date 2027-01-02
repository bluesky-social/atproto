import {
  type Fetch,
  asRequest,
  createTimedFetch,
  explicitRedirectCheckRequestTransform,
  fetchMaxSizeProcessor,
  protocolCheckRequestTransform,
} from '@atproto-labs/fetch'
import { pipe } from '@atproto-labs/pipe'
import { DEFAULT_MAX_RESPONSE_SIZE } from './constants.js'
import { createDispatcherFetch } from './fetch-dispatcher.js'
import {
  type SafeDispatcherOptions,
  buildSafeDispatcher,
} from './safe-dispatcher.js'
import { type AsDestroyable, asDestroyable } from './util.js'

export type SafeFetchOptions = SafeDispatcherOptions & {
  fetch?: Fetch<null>

  /**
   * Allows `data:` urls, which `fetch()` serves without a dispatcher.
   *
   * @default false
   */
  allowData?: boolean

  /**
   * When `false`, a `RequestInit['redirect']` value must be explicitly
   * provided as second argument to the returned function or requests will fail.
   *
   * @default false
   */
  allowImplicitRedirect?: boolean

  /**
   * Maximum time, in milliseconds, for a whole call: the redirect chain, the
   * response headers and the response body. Unlike
   * {@link SafeFetchOptions.headersTimeout} and
   * {@link SafeFetchOptions.bodyTimeout}, which bound each wait on the peer,
   * no activity of the peer extends it, so that a peer that drips its response
   * cannot keep the request open. `Infinity` disables it. It is also the
   * default of `headersTimeout` and `bodyTimeout`.
   *
   * @default 10e3
   */
  timeout?: number

  /** @deprecated Use `maxResponseSize` instead. */
  responseMaxSize?: number
}

/**
 * Creates (or wraps) a fetch function with safety checks so that it can be
 * safely used with user provided input (URL).
 *
 * @see {@link https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html}
 *
 * @note The url policy is enforced by the dispatcher (see
 * {@link buildSafeDispatcher}), on every request that is actually issued. It
 * is the only way to cover redirect hops: `fetch()` follows redirects
 * internally, above the dispatcher, so a request transform only ever observes
 * the url it was handed. A rejected url makes the returned function throw a
 * `TypeError('fetch failed')`, whose `cause` carries the reason. With
 * `redirect: 'manual'`, a redirect response is returned as is: its `location`
 * is not checked, until it is fetched through the returned function.
 *
 * @note When {@link SafeFetchOptions.allowImplicitRedirect} is `false`
 * (default), then the returned function **must** be called with an explicit
 * `redirect` property in its second argument (`'follow'`, `'error'` or
 * `'manual'`). Otherwise, if the returned fetch function is called with a
 * `Request` object (and no explicit `redirect` init object), then the
 * verification code will not be able to determine if the `redirect` property
 * was explicitly set or based on the default value (`follow`), causing it to
 * preventively block the request (throw an error). For this reason, unless you
 * set {@link SafeFetchOptions.allowImplicitRedirect} to `true`, you should
 * **not** wrap the returned function into another function that creates a
 * {@link Request} object before passing it to the function (as e.g. a logging
 * function would).
 *
 * @note The returned function owns its dispatcher: dispose of it (`await
 * using`, `destroy()` or `[Symbol.asyncDispose]()`) to destroy the dispatcher,
 * which aborts the requests in flight.
 */
export function createSafeFetch({
  fetch = globalThis.fetch,
  responseMaxSize = DEFAULT_MAX_RESPONSE_SIZE,
  maxResponseSize = responseMaxSize,
  allowData = false,
  allowImplicitRedirect = false,
  timeout = 10e3,
  headersTimeout = timeout,
  bodyTimeout = timeout,
  ...options
}: SafeFetchOptions = {}): AsDestroyable<Fetch<unknown>> {
  /**
   * Since we will be fetching from the network based on user provided
   * input, we need to make sure that the request is not vulnerable to SSRF
   * attacks. The dispatcher applies the url policy to every request it
   * issues, redirect hops included.
   *
   * @note Private IPs are allowed to reach local services, which are commonly
   * named through `/etc/hosts` or search domains: these fall back to
   * `dns.lookup`, as {@link createResolverLookup} only suits public hostnames.
   */
  const dispatcher = buildSafeDispatcher({
    ...options,
    headersTimeout,
    bodyTimeout,
    maxResponseSize,
  })

  // @NOTE pipe will not propagate the "this" context, meaning that the returned
  // function can be called with any `this` context, while the inner fetch will
  // always be called with "null".
  const safeFetch: Fetch<unknown> = pipe(
    /**
     * Require explicit `RequestInit['redirect']` mode
     */
    allowImplicitRedirect ? asRequest : explicitRedirectCheckRequestTransform(),

    /**
     * `fetch()` serves `data:`, `blob:` and `about:` urls without the
     * dispatcher, which judges `http:` and `https:` ones.
     */
    protocolCheckRequestTransform({
      'data:': allowData,
      'http:': true,
      'https:': true,
    }),

    createTimedFetch(timeout, createDispatcherFetch(dispatcher, fetch)),

    /**
     * The dispatcher's {@link SafeFetchOptions.maxResponseSize} bounds the
     * bytes as received. `fetch()` decodes the content-encoding above it, so
     * a small compressed body can decode to any size: the decoded body is
     * bounded here.
     */
    fetchMaxSizeProcessor(maxResponseSize),
  )

  return asDestroyable(safeFetch, async () => dispatcher.destroy())
}
