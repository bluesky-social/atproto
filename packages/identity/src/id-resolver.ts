import type { Fetch } from '@atproto-labs/fetch-node'
import type { DidCache } from './did/did-cache.js'
import { DidResolver } from './did/did-resolver.js'
import { createDefaultFetch } from './fetch.js'
import { HandleResolver } from './handle/index.js'

export type { Fetch }

export type IdentityResolverOpts = {
  timeout?: number
  plcUrl?: string
  didCache?: DidCache
  backupNameservers?: string[]
  /**
   * Used for the hosts the operator trusts (the PLC directory), and as the
   * inner fetch of the default {@link IdentityResolverOpts.safeFetch}, which
   * requires it to pass on the `dispatcher` of its `RequestInit`, as
   * `globalThis.fetch` does. An SSRF-protected fetch must be passed as
   * `safeFetch` instead.
   *
   * @default globalThis.fetch
   */
  fetch?: Fetch
  /**
   * Used for the hosts users choose: the handle well-known endpoint and
   * `did:web` documents.
   *
   * Defaults to an SSRF-protected fetch built on
   * {@link IdentityResolverOpts.fetch}, closed when the resolver is disposed
   * of. A supplied fetch is used **as-is** and is never re-wrapped, so pass
   * one only if it is already safe for user-controlled URLs, or
   * `globalThis.fetch` to opt out (e.g. a test suite or a dev-mode branch
   * resolving against localhost).
   */
  safeFetch?: Fetch
}

export class IdResolver implements AsyncDisposable {
  // @TODO Replace this manual disposal stack with AsyncDisposableStack when
  // available.
  readonly #destroyers: (() => Promise<void>)[] = []

  public handle: HandleResolver
  public did: DidResolver

  constructor({
    timeout = 3000,
    plcUrl,
    backupNameservers,
    didCache,
    fetch,
    safeFetch,
  }: IdentityResolverOpts = {}) {
    if (!safeFetch) {
      const disposable = createDefaultFetch({ fetch })
      this.#destroyers.push(() => disposable.destroy())
      safeFetch = disposable
    }

    this.handle = new HandleResolver({
      timeout,
      backupNameservers,
      fetch,
      safeFetch,
    })
    this.#destroyers.push(() => this.handle[Symbol.asyncDispose]())

    this.did = new DidResolver({
      timeout,
      plcUrl,
      didCache,
      fetch,
      safeFetch,
    })
    this.#destroyers.push(() => this.did[Symbol.asyncDispose]())
  }

  async [Symbol.asyncDispose](): Promise<void> {
    const errors: unknown[] = []

    while (this.#destroyers.length) {
      const dispose = this.#destroyers.pop()!
      try {
        await dispose()
      } catch (err) {
        errors.push(err)
      }
    }

    if (errors.length) {
      throw new AggregateError(errors, 'Failed to destroy some resources')
    }
  }
}
