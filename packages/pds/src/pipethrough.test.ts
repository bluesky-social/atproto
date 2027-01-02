import dns from 'node:dns'
import { Resolver } from 'node:dns/promises'
import { once } from 'node:events'
import http from 'node:http'
import type { LookupFunction } from 'node:net'
import { Readable } from 'node:stream'
import { beforeAll, describe, expect, test, vi } from 'vitest'
import { IdResolver } from '@atproto/identity'
import {
  type Dispatcher,
  RequestLimitExceededError,
  RequestTimeoutError,
} from '@atproto-labs/fetch-node'
import type { ProxyConfig } from './config/config.js'
import { envToCfg } from './config/index.js'
import {
  buildProxyAgent,
  computeProxyTo,
  parseProxyHeader,
} from './pipethrough.js'

const proxyConfig: ProxyConfig = {
  disableSsrfProtection: true,
  useSystemDnsLookup: false,
  allowHTTP2: false,
  headersTimeout: 10e3,
  bodyTimeout: 30e3,
  requestTimeout: 30e3,
  timeout: 60e3,
  maxResponseSize: 1024,
  preferCompressed: false,
}

const it = test
  // A server counting the requests that reach it
  .extend('upstream', async ({}, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()
    let arrivals = 0
    const server = stack.use(
      http.createServer((req, res) => {
        arrivals++
        // Once the request body has arrived
        req.resume().on('end', () => res.end('ok'))
      }),
    )
    await once(server.listen(0, '127.0.0.1'), 'listening')
    const address = server.address()
    if (address === null || typeof address === 'string') {
      throw new Error('expected a TCP address')
    }

    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return {
      origin: `http://127.0.0.1:${address.port}`,
      // The requests that have reached the server so far
      arrivals: () => arrivals,
    }
  })

// buildSafeDispatcher() builds an Agent of the undici major that Node.js
// bundles.
describe.each(['6.29.1', '7.30.1', '8.12.3'])(
  'buildProxyAgent with undici %s',
  (version) => {
    beforeAll(() => {
      const spy = vi
        .spyOn(process.versions, 'undici', 'get')
        .mockReturnValue(version)
      return () => spy.mockRestore()
    })

    it('turns away a request over the limit', async ({
      upstream: { origin, arrivals },
    }) => {
      let grants = 0
      const rejections: string[] = []
      await using stack = new AsyncDisposableStack()
      // One grant a second and no queue: the first request takes the grant,
      // and the second is turned away.
      const agent = stack.adopt(
        buildProxyAgent({
          ...proxyConfig,
          limiter: {
            maxRequestsPerSecond: 1,
            maxConcurrentRequests: 0,
            maxQueuedRequests: 0,
            maxQueueMs: 0,
            onGranted: () => grants++,
            onRejected: (reason) => rejections.push(reason),
          },
        }),
        (agent) => agent.close(),
      )

      const res = await agent.request({ origin, path: '/', method: 'GET' })
      expect(await res.body.text()).toBe('ok')

      await expect(
        agent.request({ origin, path: '/', method: 'GET' }),
      ).rejects.toBeInstanceOf(RequestLimitExceededError)

      expect(arrivals()).toBe(1)
      expect(grants).toBe(1)
      expect(rejections).toEqual(['queue_full'])
    })

    it('fails a request whose body is sent too slowly, and frees its slot', async ({
      upstream: { origin, arrivals },
    }) => {
      await using stack = new AsyncDisposableStack()
      const agent = stack.adopt(
        buildProxyAgent({
          ...proxyConfig,
          requestTimeout: 200,
          headersTimeout: 100,
          limiter: {
            maxRequestsPerSecond: 0,
            maxConcurrentRequests: 1,
            maxQueuedRequests: 1,
            maxQueueMs: 10e3,
          },
        }),
        (agent) => agent.close(),
      )
      // A client that writes its body one byte every 50 ms
      const body = new Readable({ read() {} })
      const drip = setInterval(() => body.push('.'), 50)
      stack.defer(() => clearInterval(drip))
      stack.defer(() => void body.destroy())

      const slow = agent.request({ origin, path: '/', method: 'POST', body })
      const next = agent.request({ origin, path: '/', method: 'GET' })

      await expect(slow).rejects.toBeInstanceOf(RequestTimeoutError)
      const res = await next
      expect(await res.body.text()).toBe('ok')
      expect(arrivals()).toBe(2)
    })
  },
)

describe('buildProxyAgent hostname resolution', () => {
  // Both the resolver and `dns.lookup` answer with a loopback address, which
  // the unicast check refuses: nothing is ever dialed.
  const origin = 'https://pds.example.social'

  function stubLookups() {
    const resolve4 = vi
      .spyOn(Resolver.prototype, 'resolve4')
      .mockResolvedValue(['127.0.0.1'])
    const resolve6 = vi
      .spyOn(Resolver.prototype, 'resolve6')
      .mockResolvedValue([])
    const lookup = vi.spyOn(dns, 'lookup').mockImplementation(((
      _hostname,
      options,
      callback,
    ) => {
      if (options.all) callback(null, [{ address: '127.0.0.1', family: 4 }])
      else callback(null, '127.0.0.1', 4)
    }) satisfies LookupFunction as typeof dns.lookup)
    return {
      resolve4,
      resolve6,
      lookup,
      [Symbol.dispose]() {
        resolve4.mockRestore()
        resolve6.mockRestore()
        lookup.mockRestore()
      },
    }
  }

  it('queries DNS with a dns.Resolver', async () => {
    using stubs = stubLookups()
    await using stack = new AsyncDisposableStack()
    const agent = stack.adopt(
      buildProxyAgent({ ...proxyConfig, disableSsrfProtection: false }),
      (agent) => agent.close(),
    )

    await expect(
      agent.request({ origin, path: '/', method: 'GET' }),
    ).rejects.toThrow('Hostname resolved to non-unicast address')

    expect(stubs.resolve4).toHaveBeenCalledWith('pds.example.social')
    expect(stubs.lookup).not.toHaveBeenCalled()
  })

  it('uses dns.lookup with useSystemDnsLookup', async () => {
    using stubs = stubLookups()
    await using stack = new AsyncDisposableStack()
    const agent = stack.adopt(
      buildProxyAgent({
        ...proxyConfig,
        disableSsrfProtection: false,
        useSystemDnsLookup: true,
      }),
      (agent) => agent.close(),
    )

    await expect(
      agent.request({ origin, path: '/', method: 'GET' }),
    ).rejects.toThrow('Hostname resolved to non-unicast address')

    expect(stubs.lookup).toHaveBeenCalledWith(
      'pds.example.social',
      expect.anything(),
      expect.any(Function),
    )
    expect(stubs.resolve4).not.toHaveBeenCalled()
    expect(stubs.resolve6).not.toHaveBeenCalled()
  })

  it('runs one dns.lookup at a time with useSystemDnsLookup, across agents', async () => {
    // Answered (with loopback) when the test says so
    const answers: (() => void)[] = []
    using lookup = vi.spyOn(dns, 'lookup').mockImplementation(((
      _hostname,
      options,
      callback,
    ) => {
      answers.push(() => {
        if (options.all) callback(null, [{ address: '127.0.0.1', family: 4 }])
        else callback(null, '127.0.0.1', 4)
      })
    }) satisfies LookupFunction as typeof dns.lookup)

    const cfg = {
      ...proxyConfig,
      disableSsrfProtection: false,
      useSystemDnsLookup: true,
    }
    await using stack = new AsyncDisposableStack()
    const agents = [0, 1].map(() =>
      stack.adopt(buildProxyAgent(cfg), (agent) => agent.close()),
    )

    const requests = agents.map((agent, i) =>
      agent
        .request({
          origin: `https://pds${i}.example.social`,
          path: '/',
          method: 'GET',
        })
        .catch((err: unknown) => err),
    )

    await until(() => lookup.mock.calls.length > 0)
    // Long enough for the other agent's connection to reach its lookup
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(lookup).toHaveBeenCalledTimes(1)

    answers[0]()
    await until(() => lookup.mock.calls.length > 1)
    answers[1]()

    for (const err of await Promise.all(requests)) {
      expect(err).toMatchObject({
        message: 'Hostname resolved to non-unicast address',
      })
    }
  })
})

async function until(condition: () => boolean) {
  const deadline = Date.now() + 5_000
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('Condition not met in 5s')
    await new Promise((resolve) => setImmediate(resolve))
  }
}

describe(computeProxyTo, () => {
  const req = {
    header: () => undefined,
  } as unknown as Parameters<typeof computeProxyTo>[1]
  const appView = {
    did: 'did:web:api.bsky.app',
    url: 'https://api.bsky.app',
  }

  it('keeps the AppView fallback when Chat is not configured', () => {
    const ctx = {
      cfg: envToCfg({
        blobstoreDiskLocation: '/tmp/blobs',
        bskyAppViewDid: appView.did,
        bskyAppViewUrl: appView.url,
      }),
    } as unknown as Parameters<typeof computeProxyTo>[0]

    expect(computeProxyTo(ctx, req, 'chat.bsky.convo.listConvos')).toBe(
      `${appView.did}#bsky_appview`,
    )
  })

  it('uses the configured Chat service for Chat methods', () => {
    const chatDid = 'did:web:api.bsky.chat'
    const ctx = {
      cfg: envToCfg({
        blobstoreDiskLocation: '/tmp/blobs',
        bskyAppViewDid: appView.did,
        bskyAppViewUrl: appView.url,
        bskyChatDid: chatDid,
        bskyChatUrl: 'https://chat.invalid',
      }),
    } as unknown as Parameters<typeof computeProxyTo>[0]

    expect(computeProxyTo(ctx, req, 'chat.bsky.convo.listConvos')).toBe(
      `${chatDid}#bsky_chat`,
    )
  })
})

describe(parseProxyHeader, () => {
  const did = 'did:plc:proxytarget'
  const url = 'https://proxy-target.invalid'
  const ctx = {
    cfg: envToCfg({ blobstoreDiskLocation: '/tmp/blobs' }),
    idResolver: new IdResolver({
      plcUrl: 'https://plc.invalid',
      fetch: async () =>
        Response.json({
          id: did,
          service: [
            {
              id: '#atproto_test',
              type: 'TestAtprotoService',
              serviceEndpoint: url,
            },
          ],
        }),
    }),
  }

  it('parses proxy header', async () => {
    await expect(parseProxyHeader(ctx, `#atproto_test`)).rejects.toThrow(
      'no did specified in proxy header',
    )

    await expect(
      parseProxyHeader(ctx, `${did}#atproto_test#foo`),
    ).rejects.toThrow('invalid proxy header format')

    await expect(parseProxyHeader(ctx, `${did}#atproto_test `)).rejects.toThrow(
      'proxy header cannot contain spaces',
    )

    await expect(parseProxyHeader(ctx, ` ${did}#atproto_test`)).rejects.toThrow(
      'proxy header cannot contain spaces',
    )

    await expect(parseProxyHeader(ctx, `did:foo#bar`)).rejects.toThrow(
      'Poorly formatted DID: did:foo',
    )

    await expect(parseProxyHeader(ctx, `did:foo:bar#baz`)).rejects.toThrow(
      'Unsupported DID method: did:foo:bar',
    )

    await expect(parseProxyHeader(ctx, `did:toString:foo#bar`)).rejects.toThrow(
      'Unsupported DID method: did:toString:foo',
    )

    await expect(parseProxyHeader(ctx, `foo#bar`)).rejects.toThrow(
      'Poorly formatted DID: foo',
    )

    await expect(parseProxyHeader(ctx, `${did}#atproto_test`)).resolves.toEqual(
      {
        did,
        url,
        serviceId: 'atproto_test',
        dispatcher: undefined,
        timeout: 60e3,
      },
    )
  })

  it('uses the configured Chat URL only for the canonical Chat service', async () => {
    // Only compared by identity
    const chatProxyAgent = {} as Dispatcher
    const chatCtx = {
      ...ctx,
      chatProxyAgent,
      cfg: envToCfg({
        blobstoreDiskLocation: '/tmp/blobs',
        bskyChatUrl: 'https://chat.invalid',
        bskyChatDid: did,
      }),
    }

    await expect(
      parseProxyHeader(chatCtx, `${did}#bsky_chat`),
    ).resolves.toEqual({
      did,
      url: 'https://chat.invalid',
      serviceId: 'bsky_chat',
      dispatcher: chatProxyAgent,
    })
    await expect(
      parseProxyHeader(chatCtx, `${did}#atproto_test`),
    ).resolves.toEqual({
      did,
      url,
      serviceId: 'atproto_test',
      dispatcher: undefined,
      timeout: 60e3,
    })
  })
})
