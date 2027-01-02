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

    // The spy does not use the dispatcher, so its response is refused.
    await expect(safeFetch('https://api.bsky.app')).rejects.toThrow(
      'fetch failed',
    )

    const request = fetch.mock.calls[0][0]
    expect(request).toBeInstanceOf(Request)
    expect((request as Request).redirect).toBe('error')
  })

  it('follows redirects when enabled', async () => {
    using fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }))
    const safeFetch = createSafeFetch({ followRedirects: true })

    // The spy does not use the dispatcher, so its response is refused.
    await expect(safeFetch('https://api.bsky.app')).rejects.toThrow(
      'fetch failed',
    )

    const request = fetch.mock.calls[0][0]
    expect(request).toBeInstanceOf(Request)
    expect((request as Request).redirect).toBe('follow')
  })

  it('allows nonstandard HTTPS ports', async () => {
    const safeFetch = createSafeFetch()

    // The port check runs before the host checks: the refusal of the ip
    // literal host, before any connection, shows the port passed.
    await expect(safeFetch('https://127.0.0.1:8443')).rejects.toSatisfy(
      (err: unknown) => {
        expect(err).toBeInstanceOf(TypeError)
        expect((err as TypeError).cause).toMatchObject({
          message:
            'Blocked by url policy (https://127.0.0.1:8443): Invalid hostname',
        })
        return true
      },
    )
  })
})
