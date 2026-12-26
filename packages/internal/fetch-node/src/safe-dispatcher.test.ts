import { once } from 'node:events'
import { type RequestListener, createServer } from 'node:http'
import type { AddressInfo, LookupFunction } from 'node:net'
import { Agent as Undici6Agent, fetch as undici6Fetch } from 'undici_v6'
import { Agent as Undici7Agent, fetch as undici7Fetch } from 'undici_v7'
import { Agent as Undici8Agent, fetch as undici8Fetch } from 'undici_v8'
import { assert, describe, expect, expectTypeOf, it, test, vi } from 'vitest'
import { createDispatcherFetch } from './fetch-dispatcher.js'
import { RequestLimitExceededError } from './interceptors/request-limiter.js'
import {
  type Dispatcher,
  type SafeDispatcherOptions,
  buildSafeDispatcher,
} from './safe-dispatcher.js'

type TestServer = AsyncDisposable & { origin: string; arrivals: () => number }

async function startServer(listener: RequestListener): Promise<TestServer> {
  await using stack = new AsyncDisposableStack()
  let arrivals = 0
  const server = stack.use(
    createServer((req, res) => {
      arrivals++
      listener(req, res)
    }),
  )
  stack.defer(() => server.closeAllConnections())
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const { port } = server.address() as AddressInfo
  const resources = stack.move()
  return {
    origin: `http://127.0.0.1:${port}`,
    arrivals: () => arrivals,
    [Symbol.asyncDispose]: () => resources.disposeAsync(),
  }
}

describe('Dispatcher', () => {
  it('is the undici Dispatcher of @types/node, with or without the DOM lib', () => {
    // This program loads the DOM lib, whose `RequestInit` has no `dispatcher`.
    expectTypeOf<Dispatcher>().not.toBeAny()
    expectTypeOf<Dispatcher>().not.toBeUnknown()
    expectTypeOf<Dispatcher>().not.toBeNever()
    expectTypeOf<Dispatcher>().toHaveProperty('dispatch')
    expectTypeOf<Dispatcher>().toHaveProperty('request')
    expectTypeOf<Dispatcher>().toHaveProperty('stream')
    expectTypeOf<Dispatcher>().toHaveProperty('destroy')
  })
})

describe(buildSafeDispatcher, () => {
  describe.each([
    { version: '6.29.1', Agent: Undici6Agent, fetch: undici6Fetch },
    { version: '7.30.1', Agent: Undici7Agent, fetch: undici7Fetch },
    { version: '8.12.3', Agent: Undici8Agent, fetch: undici8Fetch },
  ])('with undici $version', ({ version, Agent, fetch }) => {
    const build = (options: SafeDispatcherOptions) => {
      using _ = vi
        .spyOn(process.versions, 'undici', 'get')
        .mockReturnValue(version)
      return buildSafeDispatcher(options)
    }
    const fetchWith = fetch as unknown as (
      url: string,
      init: { dispatcher: Dispatcher },
    ) => Promise<Response>

    it('builds an Agent of that major', async () => {
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(
        build({
          ssrfProtection: false,
          forbiddenDomainNames: [],
        }),
        (d) => d.destroy(),
      )

      expect(dispatcher).toBeInstanceOf(Agent)
    })

    it('limits the requests of request() and fetch(), and passes their responses on whole', async () => {
      // Large enough for the consumers to pause the body.
      const body = 'x'.repeat(4 * 1024 * 1024)
      await using server = await startServer((_req, res) => {
        res.setHeader('set-cookie', ['a=1', 'b=2'])
        res.end(body)
      })
      const granted = vi.fn()
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(
        build({
          ssrfProtection: false,
          maxResponseSize: Infinity,
          limiter: { ...oneAtATime, onGranted: granted },
        }),
        (d) => d.destroy(),
      )

      const res = await dispatcher.request({
        origin: server.origin,
        path: '/',
        method: 'GET',
      })
      expect(res.headers['set-cookie']).toEqual(['a=1', 'b=2'])
      expect(await res.body.text()).toBe(body)

      const fetchRes = await fetchWith(`${server.origin}/`, { dispatcher })
      expect(fetchRes.headers.getSetCookie()).toEqual(['a=1', 'b=2'])
      expect(await fetchRes.text()).toBe(body)

      expect(granted).toHaveBeenCalledTimes(2)
    })

    it('does not retry a request that the limiter turns away', async () => {
      let answer: (() => void) | undefined
      await using server = await startServer((_req, res) => {
        answer = () => res.end('ok')
      })
      const rejected = vi.fn()
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(
        build({
          ssrfProtection: false,
          limiter: {
            ...oneAtATime,
            maxQueuedRequests: 0,
            onRejected: rejected,
          },
          retry: { maxRetries: 2, methods: ['GET'] },
        }),
        (d) => d.destroy(),
      )

      const first = dispatcher.request({
        origin: server.origin,
        path: '/',
        method: 'GET',
      })
      await vi.waitUntil(() => answer)

      await expect(
        dispatcher.request({ origin: server.origin, path: '/', method: 'GET' }),
      ).rejects.toBeInstanceOf(RequestLimitExceededError)
      expect(rejected).toHaveBeenCalledOnce()

      answer!()
      expect(await (await first).body.text()).toBe('ok')
    })

    it('frees the limiter slot of a request that never started', async () => {
      const rejected = vi.fn()
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(
        build({
          ssrfProtection: false,
          limiter: { ...oneAtATime, onRejected: rejected },
        }),
        (d) => d.destroy(),
      )
      const origin = await closedOrigin()

      for (let i = 0; i < 2; i++) {
        await expect(
          dispatcher.request({ origin, path: '/', method: 'GET' }),
        ).rejects.toSatisfy(
          (err) => !(err instanceof RequestLimitExceededError),
        )
        await expect(fetchWith(`${origin}/`, { dispatcher })).rejects.toThrow(
          'fetch failed',
        )
      }

      expect(rejected).not.toHaveBeenCalled()
    })

    it('checks the url before the limiter, and retries outside both', async () => {
      // Drops the first connection without answering.
      let dropped = false
      await using server = await startServer((req, res) => {
        if (!dropped) {
          dropped = true
          req.socket.destroy()
        } else {
          res.end('ok')
        }
      })
      const log: string[] = []
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(
        build({
          ssrfProtection: false,
          checkUrl: ({ port }) => {
            log.push('check')
            return port === '1' ? 'Refused port' : undefined
          },
          limiter: { ...oneAtATime, onGranted: () => log.push('grant') },
          retry: { maxRetries: 1, methods: ['GET'], statusCodes: [] },
        }),
        (d) => d.destroy(),
      )

      const res = await dispatcher.request({
        origin: server.origin,
        path: '/',
        method: 'GET',
      })
      expect(await res.body.text()).toBe('ok')
      expect(server.arrivals()).toBe(2)
      expect(log).toEqual(['check', 'grant', 'check', 'grant'])

      // A refused origin takes no slot.
      log.length = 0
      await expect(
        dispatcher.request({
          origin: 'http://127.0.0.1:1',
          path: '/',
          method: 'GET',
        }),
      ).rejects.toThrow('Blocked by url policy')
      expect(log).toEqual(['check'])
    })
  })

  describe('ssrfProtection', () => {
    it('is enabled by default, and refuses http', async () => {
      await using server = await startServer((_req, res) => res.end('ok'))
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(buildSafeDispatcher(), (d) => d.destroy())

      await expect(
        dispatcher.request({ origin: server.origin, path: '/', method: 'GET' }),
      ).rejects.toThrow('Forbidden protocol "http:"')
      expect(server.arrivals()).toBe(0)
    })

    it('refuses a custom port by default', async () => {
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(buildSafeDispatcher(), (d) => d.destroy())

      await expect(
        dispatcher.request({
          origin: 'https://atproto.com:8443',
          path: '/',
          method: 'GET',
        }),
      ).rejects.toThrow('Custom https: ports not allowed')
    })

    it('refuses a non-unicast ip literal by default', async () => {
      await using server = await startServer((_req, res) => res.end('ok'))
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(
        buildSafeDispatcher({ allowHttp: true, allowCustomPort: true }),
        (d) => d.destroy(),
      )

      await expect(
        dispatcher.request({ origin: server.origin, path: '/', method: 'GET' }),
      ).rejects.toThrow('Hostname is a non-unicast address')
      expect(server.arrivals()).toBe(0)
    })

    it('checks the addresses a custom lookup returns', async () => {
      await using server = await startServer((_req, res) => res.end('ok'))
      const lookup = vi.fn(loopbackLookup)
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(
        buildSafeDispatcher({ allowHttp: true, allowCustomPort: true, lookup }),
        (d) => d.destroy(),
      )

      await expect(
        dispatcher.request({
          origin: atprotoOrigin(server),
          path: '/',
          method: 'GET',
        }),
      ).rejects.toThrow('Hostname resolved to non-unicast address')
      expect(lookup).toHaveBeenCalled()
      expect(server.arrivals()).toBe(0)
    })

    it('uses a custom lookup as it is when disabled', async () => {
      await using server = await startServer((_req, res) => res.end('ok'))
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(
        buildSafeDispatcher({ ssrfProtection: false, lookup: loopbackLookup }),
        (d) => d.destroy(),
      )

      const res = await dispatcher.request({
        origin: atprotoOrigin(server),
        path: '/',
        method: 'GET',
      })
      expect(await res.body.text()).toBe('ok')
    })

    it('refuses DEFAULT_FORBIDDEN_DOMAIN_NAMES by default', async () => {
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(
        buildSafeDispatcher({ ssrfProtection: false }),
        (d) => d.destroy(),
      )

      await expect(
        dispatcher.request({
          origin: 'http://sub.example.com',
          path: '/',
          method: 'GET',
        }),
      ).rejects.toThrow('Forbidden hostname')
    })

    it('applies checkUrl before the other checks', async () => {
      const checkUrl = vi.fn(() => 'Refused by checkUrl')
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(buildSafeDispatcher({ checkUrl }), (d) =>
        d.destroy(),
      )

      await expect(
        dispatcher.request({
          origin: 'http://127.0.0.1:1',
          path: '/',
          method: 'GET',
        }),
      ).rejects.toThrow('Refused by checkUrl')
      expect(checkUrl).toHaveBeenCalledOnce()
    })

    test.each([
      {
        note: 'allowHttp',
        options: { allowHttp: false },
        origin: 'http://127.0.0.1:1',
        reason: 'Forbidden protocol "http:"',
      },
      {
        note: 'allowCustomPort',
        options: { allowCustomPort: false },
        origin: 'http://127.0.0.1:1',
        reason: 'Custom http: ports not allowed',
      },
      {
        note: 'allowIpHost',
        options: { allowIpHost: false },
        origin: 'http://127.0.0.1:1',
        reason: 'Invalid hostname',
      },
      {
        note: 'allowPrivateIps',
        options: { allowPrivateIps: false },
        origin: 'http://127.0.0.1:1',
        reason: 'Hostname is a non-unicast address',
      },
      {
        note: 'forbiddenDomainNames',
        options: { forbiddenDomainNames: ['*.example.com'] },
        origin: 'http://sub.example.com:1',
        reason: 'Forbidden hostname',
      },
    ])('applies $note without it', async ({ options, origin, reason }) => {
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(
        buildSafeDispatcher({ ssrfProtection: false, ...options }),
        (d) => d.destroy(),
      )

      await expect(
        dispatcher.request({ origin, path: '/', method: 'GET' }),
      ).rejects.toThrow(`Blocked by url policy (${origin}): ${reason}`)
    })
  })

  describe('undici timeouts', () => {
    it('fails a fetch() whose headers outlast headersTimeout', async () => {
      await using server = await startServer(() => {})
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(
        buildSafeDispatcher({ ssrfProtection: false, headersTimeout: 100 }),
        (d) => d.destroy(),
      )

      await expect(
        createDispatcherFetch(dispatcher)(server.origin),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof TypeError)
        expect(err.cause).toMatchObject({ code: 'UND_ERR_HEADERS_TIMEOUT' })
        return true
      })
    })

    it('fails a response body that stalls past bodyTimeout', async () => {
      await using server = await startServer((_req, res) => {
        res.writeHead(200).write('partial')
      })
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(
        buildSafeDispatcher({ ssrfProtection: false, bodyTimeout: 100 }),
        (d) => d.destroy(),
      )

      const res = await dispatcher.request({
        origin: server.origin,
        path: '/',
        method: 'GET',
      })
      await expect(res.body.text()).rejects.toMatchObject({
        code: 'UND_ERR_BODY_TIMEOUT',
      })
    })

    it('takes Infinity for no limit', async () => {
      await using server = await startServer((_req, res) => res.end('ok'))
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(
        buildSafeDispatcher({
          ssrfProtection: false,
          headersTimeout: Infinity,
          bodyTimeout: Infinity,
        }),
        (d) => d.destroy(),
      )

      const res = await createDispatcherFetch(dispatcher)(server.origin)
      expect(await res.text()).toBe('ok')
    })
  })

  test.each(['6.11.0', '5.28.4', '9.0.0', ''])(
    'refuses undici %o',
    (version) => {
      using _ = vi
        .spyOn(process.versions, 'undici', 'get')
        .mockReturnValue(version)

      expect(() => buildSafeDispatcher()).toThrowError()
    },
  )

  it('accepts undici 6.11.1, the oldest it supports', async () => {
    using _ = vi
      .spyOn(process.versions, 'undici', 'get')
      .mockReturnValue('6.11.1')

    await buildSafeDispatcher().destroy()
  })
})

/** One request in flight, the others queued. */
const oneAtATime = {
  maxRequestsPerSecond: 0,
  maxConcurrentRequests: 1,
  maxQueuedRequests: 10,
  maxQueueMs: 10_000,
}

/** The origin of a port that nothing listens on anymore. */
async function closedOrigin(): Promise<string> {
  const server = await startServer(() => {})
  const { origin } = server
  await server[Symbol.asyncDispose]()
  return origin
}

/** A public hostname, on the port of `server`. */
function atprotoOrigin(server: TestServer): string {
  return `http://atproto.com:${new URL(server.origin).port}`
}

/** Resolves every hostname to 127.0.0.1. */
const loopbackLookup: LookupFunction = (_hostname, options, callback) => {
  if (options.all) callback(null, [{ address: '127.0.0.1', family: 4 }])
  else callback(null, '127.0.0.1', 4)
}
