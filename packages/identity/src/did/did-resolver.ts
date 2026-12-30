import type { Fetch, GetSafeFetchOptions } from '@atproto-labs/fetch-node'
import {
  PoorlyFormattedDidError,
  UnsupportedDidMethodError,
} from '../errors.js'
import { createDefaultFetch } from '../fetch.js'
import { BaseResolver, type DidDocument } from './base-resolver.js'
import type { DidCache } from './did-cache.js'
import { DidPlcResolver } from './plc-resolver.js'
import { DidWebResolver } from './web-resolver.js'

export type { DidCache, DidDocument, Fetch }

export type DidResolverOpts = GetSafeFetchOptions & {
  timeout?: number
  plcUrl?: string
  didCache?: DidCache

  /** @see {@link IdentityResolverOpts.fetch} */
  fetch?: Fetch

  /**
   * Used for `did:web` documents.
   *
   * Defaults to an SSRF-protected fetch built on {@link DidResolverOpts.fetch},
   * closed when the resolver is disposed of. A supplied fetch is used
   * **as-is** and is never re-wrapped, so pass one only if it is already safe
   * for user-controlled URLs, or `globalThis.fetch` to opt out (e.g. a test
   * suite or a dev-mode branch resolving against localhost).
   */
  safeFetch?: Fetch
}

export class DidResolver extends BaseResolver implements AsyncDisposable {
  readonly destroy?: () => Promise<void>
  readonly methods: Map<string, BaseResolver>

  constructor({
    timeout = 3000,
    plcUrl = 'https://plc.directory',
    didCache,
    fetch = globalThis.fetch,
    safeFetch: safeFetchInput,
  }: DidResolverOpts) {
    super(didCache)
    const safeFetchLocal = safeFetchInput
      ? undefined
      : createDefaultFetch({ fetch })
    const safeFetch = safeFetchInput ?? safeFetchLocal!

    this.destroy = safeFetchLocal?.destroy.bind(safeFetchLocal)

    // do not pass cache to sub-methods or we will be double caching
    // @NOTE Explicit generic arg: tsc otherwise tries to unify the two
    // resolver types instead of widening to BaseResolver.
    this.methods = new Map<string, BaseResolver>([
      ['plc', new DidPlcResolver(plcUrl, timeout, undefined, fetch)],
      ['web', new DidWebResolver(timeout, undefined, safeFetch)],
    ])
  }

  async [Symbol.asyncDispose]() {
    await this.destroy?.()
  }

  async resolveNoCheck(did: string): Promise<unknown> {
    if (!did.startsWith('did:')) {
      throw new PoorlyFormattedDidError(did)
    }
    const methodSepIdx = did.indexOf(':', 4)
    if (methodSepIdx === -1) {
      throw new PoorlyFormattedDidError(did)
    }
    const methodName = did.slice(4, methodSepIdx)
    const method = this.methods.get(methodName)
    if (!method) {
      throw new UnsupportedDidMethodError(did)
    }
    return method.resolveNoCheck(did)
  }
}
