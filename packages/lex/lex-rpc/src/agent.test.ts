import { assert, describe, expect, expectTypeOf, it, test, vi } from 'vitest'
import {
  type Agent,
  type AgentConfig,
  type FetchHandler,
  type WebSocketFactory,
  type WebSocketHandler,
  buildAgent,
  isAgent,
} from './agent.js'

// ============================================================================
// Handler types
// ============================================================================

describe('FetchHandler', () => {
  it('only accepts a path', () => {
    expectTypeOf<FetchHandler>().parameter(0).toEqualTypeOf<`/${string}`>()
  })

  it('can be implemented by a handler accepting any URL', () => {
    expectTypeOf<
      (url: string, init: RequestInit) => Promise<Response>
    >().toExtend<FetchHandler>()
  })
})

describe('WebSocketHandler', () => {
  it('only accepts a path', () => {
    expectTypeOf<WebSocketHandler>()
      .parameter(0)
      .toEqualTypeOf<() => Promise<`/${string}`>>()
  })
})

// ============================================================================
// isAgent
// ============================================================================

describe(isAgent, () => {
  it('returns true for a valid agent with did', () => {
    const agent: Agent = {
      did: 'did:plc:example',
      fetchHandler: async () => new Response(),
    }
    expect(isAgent(agent)).toBe(true)
  })

  it('returns true for an agent without did', () => {
    const agent = { fetchHandler: async () => new Response() }
    expect(isAgent(agent)).toBe(true)
  })

  it('returns true when did is undefined', () => {
    const agent = { did: undefined, fetchHandler: async () => new Response() }
    expect(isAgent(agent)).toBe(true)
  })

  it('returns false for null', () => {
    expect(isAgent(null)).toBe(false)
  })

  it('returns false for non-objects', () => {
    expect(isAgent('string')).toBe(false)
    expect(isAgent(42)).toBe(false)
    expect(isAgent(undefined)).toBe(false)
  })

  it('returns false when fetchHandler is not a function', () => {
    expect(isAgent({ fetchHandler: 'not-a-function' })).toBe(false)
  })

  it('returns false when did is not a string', () => {
    expect(isAgent({ did: 42, fetchHandler: async () => new Response() })).toBe(
      false,
    )
  })

  it('returns false when websocketHandler is not a function', () => {
    expect(
      isAgent({
        fetchHandler: async () => new Response(),
        websocketHandler: 'not-a-function',
      }),
    ).toBe(false)
  })
})

// ============================================================================
// buildAgent
// ============================================================================

describe(buildAgent, () => {
  describe('from Agent', () => {
    it('returns the same agent instance', () => {
      const agent: Agent = {
        did: 'did:plc:example',
        fetchHandler: async () => new Response(),
      }
      expect(buildAgent(agent)).toBe(agent)
    })
  })

  describe('from FetchHandler', () => {
    it('wraps a function as an agent', () => {
      const handler: FetchHandler = async () => new Response()
      const agent = buildAgent(handler)

      expect(agent.did).toBeUndefined()
      expect(typeof agent.fetchHandler).toBe('function')
    })

    it('does not support subscriptions', () => {
      const agent = buildAgent(async () => new Response())
      expect(agent.websocketHandler).toBeUndefined()
    })
  })

  describe('from string URL', () => {
    it('throws TypeError for an invalid URL', () => {
      expect(() => buildAgent('not a url')).toThrow(TypeError)
    })

    it('creates an agent that does not support subscriptions', () => {
      const agent = buildAgent('https://example.com')
      expect(agent.websocketHandler).toBeUndefined()
    })

    it('creates an agent that prepends the service URL', async () => {
      const fetchFn = vi.fn<typeof globalThis.fetch>(async () =>
        Response.json({ ok: true }),
      )
      const agent = buildAgent({
        service: 'https://example.com',
        fetch: fetchFn,
      })

      await agent.fetchHandler('/xrpc/io.example.test', { method: 'GET' })

      expect(fetchFn).toHaveBeenCalledOnce()
      const [url, init] = fetchFn.mock.calls[0]
      expect(url).toEqual(
        new URL('/xrpc/io.example.test', 'https://example.com'),
      )
      expect(init?.method).toBe('GET')
    })

    it('has undefined did', () => {
      const agent = buildAgent('https://example.com')
      expect(agent.did).toBeUndefined()
    })
  })

  describe('from URL instance', () => {
    it('creates an agent with the URL as service', async () => {
      const fetchFn = vi.fn<typeof globalThis.fetch>(async () =>
        Response.json({ ok: true }),
      )
      const agent = buildAgent({
        service: new URL('https://example.com'),
        fetch: fetchFn,
      })

      await agent.fetchHandler('/xrpc/io.example.test', { method: 'GET' })

      expect(fetchFn).toHaveBeenCalledOnce()
      const [url] = fetchFn.mock.calls[0]
      expect(url).toEqual(
        new URL('/xrpc/io.example.test', 'https://example.com'),
      )
    })
  })

  describe('from AgentConfig', () => {
    it('exposes did from config', () => {
      const agent = buildAgent({
        did: 'did:plc:test123',
        service: 'https://example.com',
      })
      expect(agent.did).toBe('did:plc:test123')
    })

    it('ignores changes on the config object', () => {
      const config: AgentConfig = {
        did: 'did:plc:original',
        service: 'https://example.com',
      }
      const agent = buildAgent(config)
      expect(agent.did).toBe('did:plc:original')

      config.did = 'did:plc:updated'
      expect(agent.did).toBe('did:plc:original')
    })

    it('throws TypeError when fetch is not available', () => {
      const originalFetch = globalThis.fetch
      try {
        // @ts-expect-error removing fetch to simulate missing environment
        globalThis.fetch = undefined
        expect(() => buildAgent({ service: 'https://example.com' })).toThrow(
          TypeError,
        )
      } finally {
        globalThis.fetch = originalFetch
      }
    })
  })

  describe('headers', () => {
    it('sends config headers when no request headers', async () => {
      const fetchFn = vi.fn<typeof globalThis.fetch>(async () =>
        Response.json({}),
      )
      const agent = buildAgent({
        service: 'https://example.com',
        headers: { Authorization: 'Bearer token123' },
        fetch: fetchFn,
      })

      await agent.fetchHandler('/xrpc/test', { method: 'GET' })

      const [, init] = fetchFn.mock.calls[0]
      expect(init?.headers).toEqual({ Authorization: 'Bearer token123' })
    })

    it('sends request headers when no config headers', async () => {
      const fetchFn = vi.fn<typeof globalThis.fetch>(async () =>
        Response.json({}),
      )
      const agent = buildAgent({
        service: 'https://example.com',
        fetch: fetchFn,
      })

      await agent.fetchHandler('/xrpc/test', {
        method: 'GET',
        headers: { 'X-Custom': 'value' },
      })

      const [, init] = fetchFn.mock.calls[0]
      expect(init?.headers).toEqual({ 'X-Custom': 'value' })
    })

    it('merges config and request headers, with request taking priority', async () => {
      const fetchFn = vi.fn<typeof globalThis.fetch>(async () =>
        Response.json({}),
      )
      const agent = buildAgent({
        service: 'https://example.com',
        headers: { Authorization: 'Bearer default', 'X-Default': 'yes' },
        fetch: fetchFn,
      })

      await agent.fetchHandler('/xrpc/test', {
        method: 'GET',
        headers: { Authorization: 'Bearer override' },
      })

      const [, init] = fetchFn.mock.calls[0]
      const headers = new Headers(init?.headers)
      expect(headers.get('Authorization')).toBe('Bearer override')
      expect(headers.get('X-Default')).toBe('yes')
    })

    test.each([
      { note: 'a path', path: '/xrpc/test', credentials: true },
      {
        note: 'an absolute URL on the service origin',
        path: 'https://example.com/xrpc/test',
        credentials: true,
      },
      {
        note: 'an absolute URL on another origin',
        path: 'https://other.example/xrpc/test',
        credentials: false,
      },
      {
        note: 'a protocol relative URL',
        path: '//other.example/xrpc/test',
        credentials: false,
      },
    ])(
      'sends config credentials only to the service origin ($note)',
      async ({ path, credentials }) => {
        const fetchFn = vi.fn<typeof globalThis.fetch>(async () =>
          Response.json({}),
        )
        const agent = buildAgent({
          service: 'https://example.com',
          headers: {
            Authorization: 'Bearer default',
            'Proxy-Authorization': 'Basic default',
            Cookie: 'session=default',
            'X-Default': 'yes',
          },
          fetch: fetchFn,
        })

        // @ts-expect-error a caller can bypass the type
        await agent.fetchHandler(path, { method: 'GET' })

        const [, init] = fetchFn.mock.calls[0]
        expect(Object.fromEntries(new Headers(init?.headers))).toEqual(
          credentials
            ? {
                authorization: 'Bearer default',
                'proxy-authorization': 'Basic default',
                cookie: 'session=default',
                'x-default': 'yes',
              }
            : { 'x-default': 'yes' },
        )
      },
    )

    it('sends request credentials to another origin', async () => {
      const fetchFn = vi.fn<typeof globalThis.fetch>(async () =>
        Response.json({}),
      )
      const agent = buildAgent({
        service: 'https://example.com',
        headers: { Authorization: 'Bearer default' },
        fetch: fetchFn,
      })

      await agent.fetchHandler('//other.example/xrpc/test', {
        method: 'GET',
        headers: { Authorization: 'Bearer other' },
      })

      const [url, init] = fetchFn.mock.calls[0]
      expect(url).toEqual(new URL('https://other.example/xrpc/test'))
      expect(new Headers(init?.headers).get('Authorization')).toBe(
        'Bearer other',
      )
    })
  })

  describe('websocket', () => {
    function setup(config: Omit<AgentConfig, 'websocket'>) {
      const websocket = vi.fn<WebSocketFactory>(() => ({
        async *[Symbol.asyncIterator]() {},
      }))
      const { websocketHandler } = buildAgent({ ...config, websocket })
      assert(websocketHandler)
      return { websocket, websocketHandler }
    }

    it('creates no websocketHandler without a websocket function', () => {
      const agent = buildAgent({ service: 'https://example.com' })
      expect(agent.websocketHandler).toBeUndefined()
    })

    it.each([
      ['https://example.com/prefix', 'wss://example.com/xrpc/x?cursor=1'],
      ['http://localhost:2583', 'ws://localhost:2583/xrpc/x?cursor=1'],
      ['wss://example.com', 'wss://example.com/xrpc/x?cursor=1'],
      [new URL('ws://localhost:2583'), 'ws://localhost:2583/xrpc/x?cursor=1'],
    ])(
      'resolves the URL of %s on every connection',
      async (service, expected) => {
        const { websocket, websocketHandler } = setup({ service })
        const path = vi.fn(async () => '/xrpc/x?cursor=1' as const)
        websocketHandler(path, {})
        const [url] = websocket.mock.calls[0]
        expect(path).not.toHaveBeenCalled()
        expect((await url()).href).toBe(expected)
        await url()
        expect(path).toHaveBeenCalledTimes(2)
      },
    )

    it('rejects a non-http(s), non-ws(s) service', async () => {
      const { websocket, websocketHandler } = setup({
        service: 'ftp://example.com',
      })
      websocketHandler(async () => '/xrpc/x', {})
      const [url] = websocket.mock.calls[0]
      await expect(url()).rejects.toThrow(TypeError)
    })

    test.each([
      { note: 'an absolute URL', path: 'wss://other.example/xrpc/x' },
      { note: 'a protocol relative URL', path: '//other.example/xrpc/x' },
    ])('rejects $note on another origin', async ({ path }) => {
      const { websocket, websocketHandler } = setup({
        service: 'https://example.com',
        headers: { Authorization: 'Bearer default' },
      })
      // @ts-expect-error a caller can bypass the type
      websocketHandler(async () => path, {})
      const [url] = websocket.mock.calls[0]
      await expect(url()).rejects.toThrow(
        'does not match the service origin "https://example.com"',
      )
    })

    it('merges config and subscription headers, with subscription taking priority', () => {
      const { websocket, websocketHandler } = setup({
        service: 'https://example.com',
        headers: { Authorization: 'Bearer default', 'X-Default': 'yes' },
      })
      const signal = AbortSignal.abort()
      websocketHandler(async () => '/xrpc/x', {
        signal,
        headers: { Authorization: 'Bearer override' },
      })
      const [, options] = websocket.mock.calls[0]
      expect(options.signal).toBe(signal)
      const headers = new Headers(options.headers)
      expect(headers.get('Authorization')).toBe('Bearer override')
      expect(headers.get('X-Default')).toBe('yes')
    })

    it('passes no headers when neither config nor subscription has any', () => {
      const { websocket, websocketHandler } = setup({
        service: 'https://example.com',
      })
      websocketHandler(async () => '/xrpc/x', {})
      const [, options] = websocket.mock.calls[0]
      expect(options.headers).toBeUndefined()
    })
  })
})
