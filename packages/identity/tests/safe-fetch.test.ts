import { once } from 'node:events'
import { createServer } from 'node:http'
import net, { type AddressInfo } from 'node:net'
import tls from 'node:tls'
import { describe, expect, it, vi } from 'vitest'
import { createSafeFetch } from '@atproto-labs/fetch-node'
import { DidResolver, HandleResolver } from '../src/index.js'

describe('injected safeFetch', () => {
  it('routes the handle well-known request', async () => {
    const safeFetch = vi.fn(async () => new Response('did:plc:abc123\n'))
    const resolver = new HandleResolver({ safeFetch })

    expect(await resolver.resolveHttp('alice.test')).toBe('did:plc:abc123')
    expect(safeFetch).toHaveBeenCalledTimes(1)

    const [input, init] = safeFetch.mock.calls[0] as unknown as [
      URL,
      RequestInit,
    ]
    expect(String(input)).toBe('https://alice.test/.well-known/atproto-did')
    expect(init.redirect).toBe('follow')
  })

  it('does not route did:plc, which goes through fetch', async () => {
    const fetch = vi.fn(async () => Response.json({ id: 'did:plc:abc123' }))
    const safeFetch = vi.fn(async () => Response.error())
    const resolver = new DidResolver({
      plcUrl: 'https://plc.example.com',
      timeout: 1000,
      fetch,
      safeFetch,
    })

    await resolver.resolveNoCheck('did:plc:abc123')

    expect(safeFetch).not.toHaveBeenCalled()
    const [input, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit]
    expect(String(input)).toBe('https://plc.example.com/did%3Aplc%3Aabc123')
    expect(init.redirect).toBe('error')
  })

  it('routes did:web', async () => {
    const safeFetch = vi.fn(async () =>
      Response.json({ id: 'did:web:example.com' }),
    )
    const resolver = new DidResolver({ timeout: 1000, safeFetch })

    await resolver.resolveNoCheck('did:web:example.com')

    const [input, init] = safeFetch.mock.calls[0] as unknown as [
      URL,
      RequestInit,
    ]
    expect(String(input)).toBe('https://example.com/.well-known/did.json')
    expect(init.redirect).toBe('error')
  })

  it('still infers http for a localhost did:web', async () => {
    const safeFetch = vi.fn(async () =>
      Response.json({ id: 'did:web:localhost%3A2583' }),
    )
    const resolver = new DidResolver({ timeout: 1000, safeFetch })

    await resolver.resolveNoCheck('did:web:localhost%3A2583')

    const [input] = safeFetch.mock.calls[0] as unknown as [URL]
    expect(String(input)).toBe('http://localhost:2583/.well-known/did.json')
  })

  it('works with a strict createSafeFetch that forbids implicit redirects', async () => {
    // Regression guard: if the implementation ever normalizes (url, init) into
    // a Request before calling the injected fetch, the explicit-redirect check
    // throws 'Request redirect must be "error" or "manual"' and resolveHttp
    // silently returns undefined. A plain stub fetch cannot catch that; only a
    // real strict wrapper can.
    await using server = createServer((_req, res) => {
      res.end('did:plc:abc123\n')
    })
    await once(server.listen(0, '127.0.0.1'), 'listening')
    const { port } = server.address() as AddressInfo

    // Sends every request to `server`, through the dispatcher of the safe
    // fetch, which refuses the response of a request that does not use it.
    await using safeFetch = createSafeFetch({
      allowImplicitRedirect: false,
      ssrfProtection: false,
      fetch: (_input, init) => fetch(`http://127.0.0.1:${port}/`, init),
    })
    const resolver = new HandleResolver({ safeFetch })

    expect(await resolver.resolveHttp('alice.test')).toBe('did:plc:abc123')
  })
})

describe('timeouts', () => {
  function hangingFetch() {
    const seen: { reason?: Error } = {}
    const fetch = vi.fn(
      (_input: string | Request | URL, init: RequestInit = {}) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            seen.reason = (init.signal as AbortSignal).reason
            reject(seen.reason)
          })
        }),
    )
    return { fetch, seen }
  }

  it('bounds the handle well-known request with opts.timeout', async () => {
    const { fetch, seen } = hangingFetch()
    const resolver = new HandleResolver({ timeout: 10, safeFetch: fetch })

    expect(await resolver.resolveHttp('slow.test')).toBeUndefined()
    expect(seen.reason?.name).toBe('TimeoutError')
  })

  it('preserves the caller signal alongside the timeout', async () => {
    const { fetch, seen } = hangingFetch()
    const resolver = new HandleResolver({ timeout: 10_000, safeFetch: fetch })
    const controller = new AbortController()

    const promise = resolver.resolveHttp('alice.test', controller.signal)
    controller.abort()

    expect(await promise).toBeUndefined()
    expect(seen.reason).toBeInstanceOf(Error)
    expect(seen.reason?.name).toBe('AbortError')
  })
})

describe('response body cancellation', () => {
  function cancellableBody() {
    const state = { cancelled: false }
    const body = new ReadableStream({
      cancel() {
        state.cancelled = true
      },
    })
    return { body, state }
  }

  it('cancels the body when did:plc returns 404', async () => {
    const { body, state } = cancellableBody()
    const fetch = vi.fn(async () => new Response(body, { status: 404 }))
    const resolver = new DidResolver({
      plcUrl: 'https://plc.example.com',
      timeout: 1000,
      fetch,
    })

    expect(await resolver.resolveNoCheck('did:plc:abc123')).toBeNull()
    expect(state.cancelled).toBe(true)
  })

  it('cancels the body when did:plc returns a server error', async () => {
    const { body, state } = cancellableBody()
    const fetch = vi.fn(
      async () => new Response(body, { status: 500, statusText: 'Nope' }),
    )
    const resolver = new DidResolver({
      plcUrl: 'https://plc.example.com',
      timeout: 1000,
      fetch,
    })

    await expect(resolver.resolveNoCheck('did:plc:abc123')).rejects.toThrow(
      'Nope',
    )
    expect(state.cancelled).toBe(true)
  })

  it('cancels the body when did:web returns a non-ok status', async () => {
    const { body, state } = cancellableBody()
    const safeFetch = vi.fn(async () => new Response(body, { status: 500 }))
    const resolver = new DidResolver({ timeout: 1000, safeFetch })

    expect(await resolver.resolveNoCheck('did:web:example.com')).toBeNull()
    expect(state.cancelled).toBe(true)
  })
})

describe('default fetch is SSRF-protected', () => {
  // Each case asserts the request is refused *before* it reaches the network.
  // `rejects.toThrow()` alone would pass without the protection, since dialing
  // 127.0.0.1:443 fails with ECONNREFUSED anyway. The dispatcher of the default
  // fetch refuses the url before it connects, so spying on the socket
  // constructors separates "blocked by policy" from "connection refused".
  function spyDial() {
    const spies = [vi.spyOn(net, 'connect'), vi.spyOn(tls, 'connect')]
    return {
      calls: () => spies.reduce((n, s) => n + s.mock.calls.length, 0),
      [Symbol.dispose]: () => spies.forEach((s) => s.mockRestore()),
    }
  }

  it('refuses did:web on a loopback address without dialing', async () => {
    using dial = spyDial()
    const resolver = new DidResolver({ timeout: 1000 })
    await expect(resolver.resolveNoCheck('did:web:127.0.0.1')).rejects.toThrow()
    expect(dial.calls()).toBe(0)
  })

  it('refuses did:web on a link-local address without dialing', async () => {
    using dial = spyDial()
    const resolver = new DidResolver({ timeout: 1000 })
    await expect(
      resolver.resolveNoCheck('did:web:169.254.169.254'),
    ).rejects.toThrow()
    expect(dial.calls()).toBe(0)
  })

  it('refuses did:web on a custom port without dialing', async () => {
    using dial = spyDial()
    const resolver = new DidResolver({ timeout: 1000 })
    await expect(
      resolver.resolveNoCheck('did:web:example.social%3A3000'),
    ).rejects.toThrow()
    expect(dial.calls()).toBe(0)
  })

  it('refuses did:web on localhost without dialing', async () => {
    using dial = spyDial()
    const resolver = new DidResolver({ timeout: 1000 })
    await expect(resolver.resolveNoCheck('did:web:localhost')).rejects.toThrow()
    expect(dial.calls()).toBe(0)
  })

  it('refuses a loopback handle host without dialing', async () => {
    using dial = spyDial()
    const resolver = new HandleResolver({ timeout: 1000 })
    // resolveHttp swallows every error, so a block surfaces as undefined.
    expect(await resolver.resolveHttp('127.0.0.1')).toBeUndefined()
    expect(dial.calls()).toBe(0)
  })

  it('sends a public host through the default fetch and its dispatcher', async () => {
    using spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ id: 'did:web:example.social' }))
    // The spy must be installed before construction: createSafeFetch captures
    // globalThis.fetch when createDefaultFetch() runs, which is at construction.
    const resolver = new DidResolver({ timeout: 1000 })
    // The spy does not use the dispatcher, so its response is refused.
    await expect(
      resolver.resolveNoCheck('did:web:example.social'),
    ).rejects.toThrow()
    expect(spy).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ dispatcher: expect.anything() }),
    )
  })
})
