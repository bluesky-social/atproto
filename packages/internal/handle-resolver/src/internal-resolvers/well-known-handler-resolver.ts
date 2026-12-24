import {
  type Fetch,
  type GetSafeFetchOptions,
  createTimedFetch,
  fetchMaxSizeProcessor,
  getSafeFetch,
} from '@atproto-labs/fetch'
import { HandleResolverError } from '../handle-resolver-error.js'
import {
  type HandleResolver,
  type HandleResolverErrorHandler,
  type ResolveHandleOptions,
  type ResolvedHandle,
  isResolvedHandle,
} from '../types.js'

/**
 * Bounds on the well-known request, whatever the `safeFetch` used: it may be
 * unbounded (e.g. the SSRF-only default of `NodeOAuthClient`, meant for the
 * requests sent to a PDS). The response is a single DID (at most 2 KiB, per
 * the atproto DID spec), served as a static document: 256 KiB and 3 seconds
 * leave room to spare, while bounding what a hostile host can make us wait for
 * and buffer.
 */
export const WELL_KNOWN_HANDLE_TIMEOUT = 3e3
export const WELL_KNOWN_HANDLE_MAX_SIZE = 256 * 1024

const checkResponseSize = fetchMaxSizeProcessor(WELL_KNOWN_HANDLE_MAX_SIZE)

export type WellKnownHandleResolverOptions = GetSafeFetchOptions & {
  /**
   * Optional observability hook, invoked when resolution fails for a non-abort
   * reason (network error, SSRF block, non-2xx response, redirect loop, etc.).
   * The resolver still returns `null` per its contract; this only exposes the
   * cause for logging, telemetry, or surfacing a specific failure to end users.
   *
   * Configuring it on the instance (rather than per call) means it also covers
   * resolution performed internally on your behalf, e.g. by an OAuth client.
   */
  onError?: HandleResolverErrorHandler
}

export class WellKnownHandleResolver implements HandleResolver {
  protected readonly safeFetch: Fetch
  protected readonly onError?: HandleResolverErrorHandler

  constructor(options?: WellKnownHandleResolverOptions) {
    this.safeFetch = createTimedFetch(
      WELL_KNOWN_HANDLE_TIMEOUT,
      getSafeFetch(options),
    )
    this.onError = options?.onError
  }

  public async resolve(
    handle: string,
    options?: ResolveHandleOptions,
  ): Promise<ResolvedHandle> {
    const url = new URL('/.well-known/atproto-did', `https://${handle}`)

    try {
      // The handle spec allows HTTP redirects on the well-known method. The
      // safe fetch applies its URL policy to every hop, the Fetch Standard
      // stops following after 20 hops, and the timeout bounds the whole chain.
      const response = await this.safeFetch
        .call(null, url, {
          cache: options?.noCache ? 'no-cache' : undefined,
          signal: options?.signal,
          redirect: 'follow',
        })
        .then(checkResponseSize)

      // A non-2xx response (e.g. 5xx upstream, 4xx misconfigured endpoint) is
      // not a resolution success, but fetch() does not throw on it. Route it
      // through the same catch path so an onError handler sees operational
      // failures, not just transport-level errors.
      if (!response.ok) {
        throw new HandleResolverError(
          `Resolver returned HTTP ${response.status} for ${url.origin}/.well-known/atproto-did`,
        )
      }

      const text = await response.text()
      const firstLine = text.split('\n')[0]!.trim()

      if (isResolvedHandle(firstLine)) return firstLine

      return null
    } catch (err) {
      // If the abort signal fired, propagate that to the caller. Otherwise the
      // request failed for a reason that prevents resolution (network error,
      // SSRF block, 5xx, too many redirects, etc.). We still return null per
      // the resolver contract, but expose the cause through onError so callers
      // can tell "no .well-known endpoint exists" apart from operational
      // failures.
      options?.signal?.throwIfAborted()

      // Observational only: a throwing handler must not change the return
      // contract, so isolate it in its own catch.
      if (this.onError) {
        try {
          this.onError(err, { resolver: 'well-known', handle })
        } catch {
          // Ignore errors from the observability handler.
        }
      }

      return null
    }
  }
}
