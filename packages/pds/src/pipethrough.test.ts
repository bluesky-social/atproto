import diagnosticsChannel, { tracingChannel } from 'node:diagnostics_channel'
import dns from 'node:dns'
import { Resolver } from 'node:dns/promises'
import { once } from 'node:events'
import http from 'node:http'
import type { LookupFunction } from 'node:net'
import { describe, expect, test, vi } from 'vitest'
import { IdResolver } from '@atproto/identity'
import { UNTRUSTED_DESTINATION_CHANNEL } from '@atproto-labs/fetch-node'
import type { ProxyConfig } from './config/config.js'
import { envToCfg } from './config/index.js'
import {
  buildProxyAgent,
  computeProxyTo,
  parseProxyHeader,
  retryAfterSeconds,
} from './pipethrough.js'
import { ProxyLimitExceededError, ProxyLimiter } from './proxy-limiter.js'

class CountingLimiter extends ProxyLimiter {
  acquisitions = 0

  override acquire(): Promise<() => void> {
    this.acquisitions++
    return super.acquire()
  }
}

const proxyConfig: ProxyConfig = {
  disableSsrfProtection: true,
  useSystemDnsLookup: false,
  allowHTTP2: false,
  headersTimeout: 10e3,
  bodyTimeout: 30e3,
  maxResponseSize: 1024,
  maxRetries: 1,
  preferCompressed: false,
}

const it = test
  // A server counting the requests that reach it
  .extend('upstream', async ({}, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()
    let arrivals = 0
    // Drops the first connection without answering, which the agent retries.
    const server = stack.use(
      http.createServer((req, res) => {
        arrivals++
        if (arrivals === 1) req.socket.destroy()
        else res.end('ok')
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

describe('buildProxyAgent', () => {
  it('takes a limiter grant for every attempt, retries included', async ({
    upstream: { origin, arrivals },
  }) => {
    const limiter = new CountingLimiter({
      maxRequestsPerSecond: 0,
      maxConcurrentRequests: 0,
      maxQueuedRequests: 0,
      maxQueueMs: 0,
    })
    await using stack = new AsyncDisposableStack()
    const agent = stack.adopt(buildProxyAgent(proxyConfig, limiter), (agent) =>
      agent.close(),
    )
    const res = await agent.request({ origin, path: '/', method: 'GET' })
    await res.body.text()

    expect(arrivals()).toBe(2)
    expect(limiter.acquisitions).toBe(2)
  })

  it('does not report the requests of an agent without SSRF protection', async ({
    upstream: { origin },
  }) => {
    using requests = recordCreatedRequests()
    await using stack = new AsyncDisposableStack()
    const agent = stack.adopt(buildProxyAgent(proxyConfig), (agent) =>
      agent.close(),
    )
    const res = await agent.request({ origin, path: '/', method: 'GET' })
    await res.body.text()

    expect(requests.created).toEqual([
      ['/', false],
      ['/', false],
    ])
  })

  it('does not retry a request the limiter turned away', async ({
    upstream: { origin, arrivals },
  }) => {
    const limiter = new CountingLimiter({
      maxRequestsPerSecond: 0,
      maxConcurrentRequests: 1,
      maxQueuedRequests: 0,
      maxQueueMs: 0,
    })
    await using stack = new AsyncDisposableStack()
    const agent = stack.adopt(buildProxyAgent(proxyConfig, limiter), (agent) =>
      agent.close(),
    )
    // Released before the agent closes (the stack disposes in reverse order).
    const release = await limiter.acquire()
    stack.defer(() => release())

    await expect(
      agent.request({ origin, path: '/', method: 'GET' }),
    ).rejects.toBeInstanceOf(ProxyLimitExceededError)

    // One for the slot held above, one for the request: a retry would be a third.
    expect(limiter.acquisitions).toBe(2)
    expect(arrivals()).toBe(0)
  })
})

/**
 * Records the path of every request undici creates, and whether it was created
 * during a dispatch reported as sent to an untrusted destination.
 */
function recordCreatedRequests() {
  const channel = tracingChannel(UNTRUSTED_DESTINATION_CHANNEL)
  let depth = 0
  const subscribers = {
    start: () => {
      depth++
    },
    end: () => {
      depth--
    },
    asyncStart: () => {},
    asyncEnd: () => {},
    error: () => {},
  }
  const created: Array<[path: string, untrusted: boolean]> = []
  const onCreate = (message: unknown) => {
    const { request } = message as { request: { path: string } }
    created.push([request.path, depth > 0])
  }
  channel.subscribe(subscribers)
  diagnosticsChannel.subscribe('undici:request:create', onCreate)
  return {
    created,
    [Symbol.dispose]() {
      diagnosticsChannel.unsubscribe('undici:request:create', onCreate)
      channel.unsubscribe(subscribers)
    },
  }
}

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

  it('reports the requests it sends as sent to an untrusted destination, retries included', async () => {
    using _stubs = stubLookups()
    using requests = recordCreatedRequests()
    await using stack = new AsyncDisposableStack()
    const agent = stack.adopt(
      buildProxyAgent({ ...proxyConfig, disableSsrfProtection: false }),
      (agent) => agent.close(),
    )

    await expect(
      agent.request({ origin, path: '/', method: 'GET' }),
    ).rejects.toThrow('Hostname resolved to non-unicast address')

    // The connect-time lookup fails, which the agent retries
    expect(requests.created).toEqual([
      ['/', true],
      ['/', true],
    ])
  })

  it('does not report the requests it sends to a configured service', async () => {
    using _stubs = stubLookups()
    using requests = recordCreatedRequests()
    await using stack = new AsyncDisposableStack()
    const agent = stack.adopt(
      buildProxyAgent(
        { ...proxyConfig, disableSsrfProtection: false },
        undefined,
        [`${origin}/some/path`],
      ),
      (agent) => agent.close(),
    )

    await expect(
      agent.request({ origin, path: '/', method: 'GET' }),
    ).rejects.toThrow('Hostname resolved to non-unicast address')

    expect(requests.created).toEqual([
      ['/', false],
      ['/', false],
    ])
  })

  it('reports the requests it sends to other hosts than the configured services', async () => {
    using _stubs = stubLookups()
    using requests = recordCreatedRequests()
    await using stack = new AsyncDisposableStack()
    const agent = stack.adopt(
      buildProxyAgent(
        { ...proxyConfig, disableSsrfProtection: false },
        undefined,
        ['https://mod.example.com', 'https://report.example.com'],
      ),
      (agent) => agent.close(),
    )

    await expect(
      agent.request({ origin, path: '/', method: 'GET' }),
    ).rejects.toThrow('Hostname resolved to non-unicast address')

    expect(requests.created).toEqual([
      ['/', true],
      ['/', true],
    ])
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
      // A retry would queue another lookup, never answered
      maxRetries: 0,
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

describe('retryAfterSeconds', () => {
  it('spreads clients over 5 seconds past the time the queue needs to drain', () => {
    expect(retryAfterSeconds(2500, () => 0)).toBe(3)
    expect(retryAfterSeconds(2500, () => 0.5)).toBe(6)
    expect(retryAfterSeconds(2500, () => 0.999)).toBe(8)
  })
})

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
        isConfiguredAppView: false,
        isConfiguredChat: false,
      },
    )
  })

  it('uses the configured Chat URL only for the canonical Chat service', async () => {
    const chatCtx = {
      ...ctx,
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
      isConfiguredAppView: false,
      isConfiguredChat: true,
    })
    await expect(
      parseProxyHeader(chatCtx, `${did}#atproto_test`),
    ).resolves.toEqual({
      did,
      url,
      serviceId: 'atproto_test',
      isConfiguredAppView: false,
      isConfiguredChat: false,
    })
  })
})
