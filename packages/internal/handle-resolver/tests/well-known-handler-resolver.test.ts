import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { AtprotoHandleResolver, isResolvedHandle } from '../src/index.js'
import {
  WELL_KNOWN_HANDLE_MAX_SIZE,
  WELL_KNOWN_HANDLE_TIMEOUT,
  WellKnownHandleResolver,
} from '../src/internal-resolvers/well-known-handler-resolver.js'

const DID = 'did:web:example.com'

function fetchReturning(resp: () => Response): typeof globalThis.fetch {
  return (async (_url: unknown, init?: RequestInit) => {
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError')
    return resp()
  }) as unknown as typeof globalThis.fetch
}

function fetchThrowing(err: unknown): typeof globalThis.fetch {
  return (async (_url: unknown, init?: RequestInit) => {
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError')
    throw err
  }) as unknown as typeof globalThis.fetch
}

describe('handle-resolver onError observability (#4215)', () => {
  it('sanity: sample DID is a valid atproto DID', () => {
    expect(isResolvedHandle(DID)).toBe(true)
  })

  describe('WellKnownHandleResolver', () => {
    it('200 + valid DID resolves and does not fire onError', async () => {
      const onError = vi.fn()
      const resolver = new WellKnownHandleResolver({
        safeFetch: fetchReturning(() => new Response(`${DID}\n`)),
        onError,
      })
      const result = await resolver.resolve('alice.test')
      expect(result).toBe(DID)
      expect(onError).not.toHaveBeenCalled()
    })

    it('200 + non-DID body returns null and does not fire onError', async () => {
      const onError = vi.fn()
      const resolver = new WellKnownHandleResolver({
        safeFetch: fetchReturning(() => new Response('not-a-did')),
        onError,
      })
      const result = await resolver.resolve('alice.test')
      expect(result).toBeNull()
      expect(onError).not.toHaveBeenCalled()
    })

    it('non-2xx returns null and fires onError once with well-known context', async () => {
      const onError = vi.fn()
      const resolver = new WellKnownHandleResolver({
        safeFetch: fetchReturning(
          () => new Response('Internal Server Error', { status: 500 }),
        ),
        onError,
      })
      const result = await resolver.resolve('alice.test')
      expect(result).toBeNull()
      expect(onError).toHaveBeenCalledTimes(1)
      const [err, context] = onError.mock.calls[0]
      expect(context).toEqual({ resolver: 'well-known', handle: 'alice.test' })
      expect(String((err as Error).message)).toContain('500')
    })

    it('network error returns null and forwards the underlying error to onError', async () => {
      const onError = vi.fn()
      const boom = new TypeError('fetch failed')
      const resolver = new WellKnownHandleResolver({
        safeFetch: fetchThrowing(boom),
        onError,
      })
      const result = await resolver.resolve('alice.test')
      expect(result).toBeNull()
      expect(onError).toHaveBeenCalledTimes(1)
      expect(onError.mock.calls[0][0]).toBe(boom)
    })

    it('a throwing onError handler cannot change the return contract (still resolves to null)', async () => {
      const resolver = new WellKnownHandleResolver({
        safeFetch: fetchReturning(() => new Response('x', { status: 503 })),
        onError: () => {
          throw new Error('handler boom')
        },
      })
      const result = await resolver.resolve('alice.test')
      expect(result).toBeNull()
    })

    it('non-2xx without an onError handler still returns null', async () => {
      const resolver = new WellKnownHandleResolver({
        safeFetch: fetchReturning(() => new Response('x', { status: 502 })),
      })
      await expect(resolver.resolve('alice.test')).resolves.toBeNull()
    })

    it('an already-aborted signal rejects and skips onError', async () => {
      const onError = vi.fn()
      const ac = new AbortController()
      ac.abort()
      const resolver = new WellKnownHandleResolver({
        safeFetch: fetchThrowing(new TypeError('net')),
        onError,
      })
      await expect(
        resolver.resolve('alice.test', { signal: ac.signal }),
      ).rejects.toThrow()
      expect(onError).not.toHaveBeenCalled()
    })
  })

  describe('AtprotoHandleResolver (DNS + well-known)', () => {
    it('resolves via well-known on a DNS miss', async () => {
      const resolver = new AtprotoHandleResolver({
        resolveTxt: async () => null,
        safeFetch: fetchReturning(() => new Response(DID)),
      })
      await expect(resolver.resolve('alice.test')).resolves.toBe(DID)
    })

    it('onError set on the instance fires for the well-known leg on a DNS miss', async () => {
      const onError = vi.fn()
      const resolver = new AtprotoHandleResolver({
        resolveTxt: async () => null,
        safeFetch: fetchReturning(() => new Response('x', { status: 500 })),
        onError,
      })
      await expect(resolver.resolve('alice.test')).resolves.toBeNull()
      expect(onError).toHaveBeenCalledTimes(1)
      expect(onError.mock.calls[0][1]).toEqual({
        resolver: 'well-known',
        handle: 'alice.test',
      })
    })

    it('a throwing onError on the well-known leg does not reject the composed resolve', async () => {
      // DNS miss forces the well-known leg; a 5xx there fires onError. Without
      // the guard, a throwing handler would intermittently reject resolve()
      // instead of returning null. This is the regression this test locks down.
      const resolver = new AtprotoHandleResolver({
        resolveTxt: async () => null,
        safeFetch: fetchReturning(() => new Response('x', { status: 500 })),
        onError: () => {
          throw new Error('handler boom')
        },
      })
      await expect(resolver.resolve('alice.test')).resolves.toBeNull()
    })

    it('prefers a DNS hit even when the well-known endpoint errors', async () => {
      const resolver = new AtprotoHandleResolver({
        resolveTxt: async () => [`did=${DID}`],
        safeFetch: fetchReturning(() => new Response('x', { status: 500 })),
      })
      await expect(resolver.resolve('bob.test')).resolves.toBe(DID)
    })
  })
})

describe('WellKnownHandleResolver bounds', () => {
  it('refuses a response larger than the maximum size', async () => {
    const onError = vi.fn()
    const resolver = new WellKnownHandleResolver({
      // A valid DID, followed by more than the maximum size
      safeFetch: fetchReturning(
        () => new Response(`${DID}\n${' '.repeat(WELL_KNOWN_HANDLE_MAX_SIZE)}`),
      ),
      onError,
    })

    expect(await resolver.resolve('alice.example.com')).toBeNull()
    expect(onError).toHaveBeenCalledOnce()
    expect(onError.mock.calls[0][0]).toMatchObject({
      message: 'Response too large',
    })
  })

  it('gives up on a host that does not answer in time', async () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const onError = vi.fn()
    const resolver = new WellKnownHandleResolver({
      // Never answers, unless aborted
      safeFetch: ((_url: unknown, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(init.signal!.reason),
          )
        })) as typeof globalThis.fetch,
      onError,
    })

    const result = resolver.resolve('alice.example.com')
    await vi.advanceTimersByTimeAsync(WELL_KNOWN_HANDLE_TIMEOUT)

    expect(await result).toBeNull()
    expect(onError.mock.calls[0][0]).toMatchObject({ name: 'TimeoutError' })
  })
})

/**
 * A `fetch` that handles redirects the way the Fetch Standard requires: a 3xx
 * response is followed under `redirect: 'follow'`, up to 20 hops, and rejects
 * under `redirect: 'error'`.
 */
function fetchThroughRedirects(
  routes: Record<string, { location: string } | { body: string }>,
): typeof globalThis.fetch {
  return (async (input: unknown, init?: RequestInit) => {
    let url = new URL(String(input))
    for (let hops = 0; ; hops++) {
      if (init?.signal?.aborted) {
        throw new DOMException('aborted', 'AbortError')
      }
      const route = routes[url.href]
      if (!route) return new Response('Not Found', { status: 404 })
      if ('body' in route) return new Response(route.body)
      if (init?.redirect === 'error') {
        throw new TypeError('unexpected redirect')
      }
      if (hops >= 20) throw new TypeError('redirect count exceeded')
      url = new URL(route.location, url)
    }
  }) as typeof globalThis.fetch
}

describe('WellKnownHandleResolver redirects (#6206)', () => {
  it('follows redirects to the well-known document', async () => {
    const onError = vi.fn()
    const resolver = new WellKnownHandleResolver({
      safeFetch: fetchThroughRedirects({
        'https://alice.test/.well-known/atproto-did': {
          location: '/atproto-did',
        },
        'https://alice.test/atproto-did': {
          location: 'https://cdn.alice.test/atproto-did',
        },
        'https://cdn.alice.test/atproto-did': { body: `${DID}\n` },
      }),
      onError,
    })

    await expect(resolver.resolve('alice.test')).resolves.toBe(DID)
    expect(onError).not.toHaveBeenCalled()
  })

  it('follows redirects on the well-known leg of AtprotoHandleResolver', async () => {
    const resolver = new AtprotoHandleResolver({
      resolveTxt: async () => null,
      safeFetch: fetchThroughRedirects({
        'https://alice.test/.well-known/atproto-did': {
          location: 'https://alice.test/atproto-did',
        },
        'https://alice.test/atproto-did': { body: DID },
      }),
    })

    await expect(resolver.resolve('alice.test')).resolves.toBe(DID)
  })

  it('gives up on a redirect loop and reports it through onError', async () => {
    const onError = vi.fn()
    const resolver = new WellKnownHandleResolver({
      safeFetch: fetchThroughRedirects({
        'https://alice.test/.well-known/atproto-did': {
          location: '/.well-known/atproto-did',
        },
      }),
      onError,
    })

    await expect(resolver.resolve('alice.test')).resolves.toBeNull()
    expect(onError).toHaveBeenCalledOnce()
    expect(String(onError.mock.calls[0][0])).toContain('redirect')
  })
})
