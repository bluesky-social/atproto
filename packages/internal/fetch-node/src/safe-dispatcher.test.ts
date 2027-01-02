import { once } from 'node:events'
import { type RequestListener, createServer } from 'node:http'
import type { AddressInfo, LookupFunction } from 'node:net'
import { Readable } from 'node:stream'
import { Agent as Undici6Agent, fetch as undici6Fetch } from 'undici_v6'
import { Agent as Undici7Agent, fetch as undici7Fetch } from 'undici_v7'
import { Agent as Undici8Agent, fetch as undici8Fetch } from 'undici_v8'
import { assert, describe, expect, expectTypeOf, it, test, vi } from 'vitest'
import { createDispatcherFetch } from './fetch-dispatcher.js'
import { RequestLimitExceededError } from './interceptors/request-limiter.js'
import { RequestTimeoutError } from './interceptors/request-timeout.js'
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
      init: RequestInit & { dispatcher: Dispatcher; duplex?: 'half' },
    ) => Promise<Response>

    it('builds an Agent of that major', async () => {
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(
        // No interceptor to compose
        build({
          ssrfProtection: false,
          forbiddenDomainNames: [],
          requestTimeout: 0,
        }),
        (d) => d.destroy(),
      )

      expect(dispatcher).toBeInstanceOf(Agent)
    })

    it('fails a request whose body is sent slower than requestTimeout allows', async () => {
      await using server = await startServer(() => {})
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(
        build({
          ssrfProtection: false,
          requestTimeout: 200,
          headersTimeout: 100,
        }),
        (d) => d.destroy(),
      )
      // A chunk every 50 ms, which headersTimeout lets through
      const drip = setInterval(() => upload.push('.'), 50)
      stack.defer(() => clearInterval(drip))
      const upload = new Readable({ read() {} })
      stack.defer(() => void upload.destroy())

      const startedAt = Date.now()
      await expect(
        dispatcher.request({
          origin: server.origin,
          path: '/',
          method: 'POST',
          body: upload,
        }),
      ).rejects.toBeInstanceOf(RequestTimeoutError)
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(190)
    })

    it('fails a fetch() whose body is sent slower than requestTimeout allows', async () => {
      await using server = await startServer(() => {})
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(
        build({
          ssrfProtection: false,
          requestTimeout: 200,
          headersTimeout: 100,
        }),
        (d) => d.destroy(),
      )
      let drip: ReturnType<typeof setInterval> | undefined
      stack.defer(() => clearInterval(drip))
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          drip = setInterval(() => controller.enqueue(new Uint8Array(1)), 50)
        },
      })

      await expect(
        fetchWith(`${server.origin}/`, {
          dispatcher,
          method: 'POST',
          body,
          duplex: 'half',
        }),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof TypeError)
        expect(err.cause).toBeInstanceOf(RequestTimeoutError)
        return true
      })
    })

    it('leaves a response that started in time to bodyTimeout', async () => {
      await using server = await startServer((_req, res) => {
        res.writeHead(200).write('a')
        setTimeout(() => res.end('b'), 400)
      })
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(
        build({
          ssrfProtection: false,
          requestTimeout: 100,
          headersTimeout: 100,
        }),
        (d) => d.destroy(),
      )

      const res = await dispatcher.request({
        origin: server.origin,
        path: '/',
        method: 'GET',
      })
      expect(await res.body.text()).toBe('ab')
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

    it('turns away a request over the limit with RequestLimitExceededError', async () => {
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

    it('checks the url before the limiter', async () => {
      await using server = await startServer((_req, res) => res.end('ok'))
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
        }),
        (d) => d.destroy(),
      )

      const res = await dispatcher.request({
        origin: server.origin,
        path: '/',
        method: 'GET',
      })
      expect(await res.body.text()).toBe('ok')
      expect(log).toEqual(['check', 'grant'])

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

  describe('requestTimeout', () => {
    test.each([
      { note: 'a negative value', options: { requestTimeout: -1 } },
      { note: 'NaN', options: { requestTimeout: NaN } },
      {
        note: 'a value that setTimeout cannot wait',
        options: { requestTimeout: 2 ** 31 },
      },
    ])('refuses $note', ({ options }) => {
      expect(() => buildSafeDispatcher(options)).toThrow(TypeError)
    })

    test.each([0, Infinity])('is disabled by %o', async (requestTimeout) => {
      await using server = await startServer((req, res) => {
        req.resume().on('end', () => res.end('ok'))
      })
      await using stack = new AsyncDisposableStack()
      const dispatcher = stack.adopt(
        buildSafeDispatcher({
          ssrfProtection: false,
          headersTimeout: 100,
          requestTimeout,
        }),
        (d) => d.destroy(),
      )
      // A body that takes longer to send than headersTimeout
      const upload = new Readable({ read() {} })
      const drip = setInterval(() => upload.push('.'), 50)
      stack.defer(() => clearInterval(drip))
      setTimeout(() => {
        clearInterval(drip)
        upload.push(null)
      }, 400)

      const res = await dispatcher.request({
        origin: server.origin,
        path: '/',
        method: 'POST',
        body: upload,
      })
      expect(await res.body.text()).toBe('ok')
    })
  })

  test.each(['5.28.4', '9.0.0', ''])('refuses undici %o', (version) => {
    using _ = vi
      .spyOn(process.versions, 'undici', 'get')
      .mockReturnValue(version)

    expect(() => buildSafeDispatcher()).toThrowError(
      'does not support your version of undici',
    )
  })

  // The minor version is checked by createDispatcherFetch(), which needs it.
  test.each(['6.0.0', '7.0.0', '8.0.0'])(
    'accepts undici %o',
    async (version) => {
      using _ = vi
        .spyOn(process.versions, 'undici', 'get')
        .mockReturnValue(version)

      await buildSafeDispatcher().destroy()
    },
  )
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
