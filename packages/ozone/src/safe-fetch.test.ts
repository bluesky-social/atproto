import { describe, expect, it, vi } from 'vitest'
import { createSafeFetch } from './safe-fetch.js'

describe('safe fetch', () => {
  it.each([
    'http://example.com',
    'https://localhost',
    'https://127.0.0.1',
    'https://[::1]',
    'https://169.254.169.254',
  ])('rejects unsafe target %s', async (target) => {
    const safeFetch = createSafeFetch()
    await expect(safeFetch(target)).rejects.toThrow()
  })

  it('disables redirects', async () => {
    using fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }))
    const safeFetch = createSafeFetch()

    await safeFetch('https://api.bsky.app')

    const request = fetch.mock.calls[0][0]
    expect(request).toBeInstanceOf(Request)
    expect((request as Request).redirect).toBe('error')
  })

  it('follows redirects when enabled', async () => {
    using fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }))
    const safeFetch = createSafeFetch({ followRedirects: true })

    await safeFetch('https://api.bsky.app')

    const request = fetch.mock.calls[0][0]
    expect(request).toBeInstanceOf(Request)
    expect((request as Request).redirect).toBe('follow')
  })

  it('allows nonstandard HTTPS ports', async () => {
    using fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }))
    const safeFetch = createSafeFetch()

    await safeFetch('https://api.bsky.app:8443')

    expect(fetch).toHaveBeenCalled()
  })
})
