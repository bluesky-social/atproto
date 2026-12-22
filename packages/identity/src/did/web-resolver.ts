import { type Fetch, cancelBody } from '@atproto-labs/fetch-node'
import {
  PoorlyFormattedDidError,
  UnsupportedDidWebPathError,
} from '../errors.js'
import { createDefaultFetch } from '../fetch.js'
import { BaseResolver } from './base-resolver.js'
import type { DidCache } from './did-cache.js'

export const DOC_PATH = '/.well-known/did.json'

export type { DidCache, Fetch }

export class DidWebResolver extends BaseResolver implements AsyncDisposable {
  // @TODO replace with AsyncDisposable (AsyncDisposableStack)
  readonly #destroyers: Array<() => Promise<void>> = []
  readonly safeFetch: Fetch

  constructor(
    public timeout: number,
    public cache?: DidCache,
    /**
     * @note the fetch function returned by createDefaultFetch needs to be
     * disposed (e.g. to close keep-alive connections when the server shuts
     * down). Using a default here is *not* recommended. Instead, provide your
     * own fetch function with an explicit resource cleanup strategy.
     */
    safeFetch?: Fetch<any>,
  ) {
    super(cache)

    if (safeFetch) {
      this.safeFetch = safeFetch
    } else {
      const safeFetchLocal = createDefaultFetch()
      this.safeFetch = safeFetchLocal
      this.#destroyers.push(safeFetchLocal.destroy.bind(safeFetchLocal))
    }
  }

  async [Symbol.asyncDispose]() {
    const errors: unknown[] = []
    while (this.#destroyers.length > 0) {
      const destroyer = this.#destroyers.pop()!
      try {
        await destroyer()
      } catch (err) {
        errors.push(err)
      }
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, 'Errors occurred during async dispose')
    }
  }

  async resolveNoCheck(did: string): Promise<unknown> {
    const parsedId = did.split(':').slice(2).join(':')
    const parts = parsedId.split(':').map(decodeURIComponent)
    let path: string
    if (parts.length < 1) {
      throw new PoorlyFormattedDidError(did)
    } else if (parts.length === 1) {
      path = parts[0] + DOC_PATH
    } else {
      // how we *would* resolve a did:web with path, if atproto supported it
      //path = parts.join('/') + '/did.json'
      throw new UnsupportedDidWebPathError(did)
    }

    const url = new URL(`https://${path}`)
    if (url.hostname === 'localhost') {
      // @NOTE Inert under the default (SSRF-protected) fetch, which rejects
      // http: and private addresses. Retained because it is what makes
      // did:web:localhost%3A<port> resolvable when a fetch is injected.
      url.protocol = 'http'
    }

    const res = await this.safeFetch.call(null, url, {
      redirect: 'error',
      headers: { accept: 'application/did+ld+json,application/json' },
      signal: AbortSignal.timeout(this.timeout),
    })

    // Positively not found, versus due to e.g. network error
    if (!res.ok) {
      await cancelBody(res)
      return null
    }

    return res.json()
  }
}
