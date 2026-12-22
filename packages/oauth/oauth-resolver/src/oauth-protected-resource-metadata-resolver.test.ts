import { describe, expect, it, vi } from 'vitest'
import type { Fetch } from '@atproto-labs/fetch'
import { SimpleStoreMemory } from '@atproto-labs/simple-store-memory'
import { OAuthProtectedResourceMetadataResolver } from './oauth-protected-resource-metadata-resolver.js'

describe(OAuthProtectedResourceMetadataResolver, () => {
  it('refuses redirects', async () => {
    using safeFetch = vi.fn<Fetch>(async (input, init) => {
      switch (
        init?.redirect ??
        (input instanceof Request ? input.redirect : undefined)
      ) {
        case 'manual':
          return Response.redirect('https://elsewhere.example.com/', 302)
        case 'error':
          throw new Error('Redirect not allowed')
        default: // Default is to "follow"
          return Response.json({ invalid: 'data' })
      }
    })

    const resolver = new OAuthProtectedResourceMetadataResolver(
      new SimpleStoreMemory({ max: 10 }),
      { safeFetch },
    )

    await expect(resolver.get('https://pds.example.com')).rejects.toThrow()
    expect(safeFetch).toHaveBeenCalledOnce()
    expect(safeFetch.mock.calls[0]![1]!.redirect).toBe('error')
  })
})
