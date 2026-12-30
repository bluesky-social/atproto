import { describe, expect, it, vi } from 'vitest'
import { createSafeFetch } from '@atproto-labs/fetch-node'
import { CachedHandleResolver } from '@atproto-labs/handle-resolver-node'
import { setupProvider } from './_provider.test.js'
import { OAuthProvider } from './oauth-provider.js'

// Exposes the safe fetch the provider creates
vi.mock('@atproto-labs/fetch-node', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const createSafeFetch = actual.createSafeFetch as (
    options: unknown,
  ) => unknown
  return { ...actual, createSafeFetch: vi.fn(createSafeFetch) }
})

describe('OAuthProvider safeFetch', () => {
  it('accepts globalThis.fetch without a fetch', async () => {
    const { provider } = await setupProvider({ safeFetch: globalThis.fetch })
    await using _ = provider
    expect(provider).toBeInstanceOf(OAuthProvider)
  })

  it('accepts a custom fetch', async () => {
    const { provider } = await setupProvider({
      safeFetch: async () => new Response(null, { status: 404 }),
    })
    await using _ = provider
    expect(provider).toBeInstanceOf(OAuthProvider)
  })

  it('creates a safe fetch when given none, which it disposes of', async () => {
    const { provider } = await setupProvider({ safeFetch: null })
    await provider.destroy()
    // Disposing of it again is safe
    await expect(provider[Symbol.asyncDispose]()).resolves.toBeUndefined()
  })

  it('refuses http: in the safe fetch it creates, even with allowHttp', async () => {
    const fetch = vi.fn(async () => Response.json({}))
    vi.mocked(createSafeFetch).mockClear()
    const { provider } = await setupProvider({
      safeFetch: null,
      allowHttp: true,
      fetch,
    })
    await using _ = provider

    expect(createSafeFetch).toHaveBeenCalledExactlyOnceWith({ fetch })
    const safeFetch = vi.mocked(createSafeFetch).mock.results[0].value

    await expect(
      safeFetch('http://client.example.com/client-metadata.json', {
        redirect: 'error',
      }),
    ).rejects.toThrow('Forbidden protocol "http:"')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does not dispose of a handle resolver it was given', async () => {
    const dispose = vi.fn(async () => {})
    const handleResolver = Object.assign(
      new CachedHandleResolver({ resolve: async () => null }),
      { [Symbol.asyncDispose]: dispose },
    )
    const { provider } = await setupProvider({ handleResolver })

    await provider.destroy()

    expect(dispose).not.toHaveBeenCalled()
  })
})
