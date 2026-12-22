import type { Fetch } from '@atproto-labs/fetch-node'
import { BaseResolver } from './base-resolver.js'
import type { DidCache } from './did-cache.js'

export type { DidCache, Fetch }

export class DidPlcResolver extends BaseResolver {
  constructor(
    public plcUrl: string,
    public timeout: number,
    public cache?: DidCache,
    private fetch: Fetch = globalThis.fetch,
  ) {
    super(cache)
  }

  async resolveNoCheck(did: string): Promise<unknown> {
    const url = new URL(`/${encodeURIComponent(did)}`, this.plcUrl)
    const res = await this.fetch.call(null, url, {
      redirect: 'error',
      headers: { accept: 'application/did+ld+json,application/json' },
      signal: AbortSignal.timeout(this.timeout),
    })

    // Positively not found, versus due to e.g. network error
    if (res.status === 404) {
      await res.body?.cancel()
      return null
    }

    if (!res.ok) {
      await res.body?.cancel()
      throw Object.assign(new Error(res.statusText), { status: res.status })
    }

    return res.json()
  }
}
