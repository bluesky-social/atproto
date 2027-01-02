import {
  type GetSafeFetchOptions,
  createSafeFetch,
} from '@atproto-labs/fetch-node'
import {
  AtprotoHandleResolver,
  type HandleResolver,
  type HandleResolverErrorHandler,
} from '@atproto-labs/handle-resolver'
import {
  nodeResolveTxtDefault,
  nodeResolveTxtFactory,
} from './node-resolve-txt-factory.js'

export type AtprotoHandleResolverNodeOptions = GetSafeFetchOptions & {
  /**
   * The inner fetch of the default
   * {@link AtprotoHandleResolverNodeOptions.safeFetch}. It must pass on the
   * `dispatcher` of its `RequestInit`, as `globalThis.fetch` does: the default
   * safe fetch refuses the response to a request that did not go through its
   * dispatcher.
   *
   * @default globalThis.fetch
   */
  fetch?: GetSafeFetchOptions['fetch']

  /**
   * List of backup nameservers to use in case the primary ones fail. Will
   * default to no fallback nameservers.
   */
  fallbackNameservers?: string[]

  /**
   * Optional observability hook, invoked when handle resolution fails for a
   * non-abort reason (network error, SSRF block, non-2xx response, etc.). The
   * resolver still returns `null`; this only exposes the cause for logging or
   * telemetry. Handy for diagnosing why a handle fails to resolve, e.g. when a
   * PDS sits behind a firewall that trips SSRF protection.
   */
  onError?: HandleResolverErrorHandler
}

export class AtprotoHandleResolverNode
  extends AtprotoHandleResolver
  implements HandleResolver, AsyncDisposable
{
  #destroy?: () => Promise<void>

  /**
   * @note only needs to be destroyed/disposed if no
   * {@link AtprotoHandleResolverNodeOptions.safeFetch safeFetch} is provided to
   * the constructor.
   */
  constructor({
    fetch = globalThis.fetch,
    safeFetch,
    fallbackNameservers,
    onError,
  }: AtprotoHandleResolverNodeOptions = {}) {
    const safeFetchLocal = safeFetch
      ? undefined
      : createSafeFetch({
          fetch,
          timeout: 3000, // 3 seconds
          ssrfProtection: true,
          responseMaxSize: 10 * 1024, // DID are max 2048 characters, 10kb for safety
        })

    super({
      fetch,
      safeFetch: safeFetchLocal ?? safeFetch,
      resolveTxt: nodeResolveTxtDefault,
      resolveTxtFallback: fallbackNameservers?.length
        ? nodeResolveTxtFactory(fallbackNameservers)
        : undefined,
      onError,
    })

    this.#destroy = safeFetchLocal?.destroy.bind(safeFetchLocal)
  }

  async destroy() {
    try {
      return this.#destroy?.call(null)
    } finally {
      this.#destroy = undefined
    }
  }

  async [Symbol.asyncDispose]() {
    return this.destroy()
  }
}
