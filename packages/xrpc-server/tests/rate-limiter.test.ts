import type { RateLimiterAbstract } from 'rate-limiter-flexible'
import { describe, expect, test } from 'vitest'
import { MINUTE } from '@atproto/common'
import type { LexiconDoc } from '@atproto/lexicon'
import { XrpcClient } from '@atproto/xrpc'
import * as xrpcServer from '../src/index.js'
import { MemoryRateLimiter } from '../src/index.js'
import { serveFixture } from './_fixtures.js'

const LEXICONS: LexiconDoc[] = [
  {
    lexicon: 1,
    id: 'io.example.authLimit',
    defs: {
      main: {
        type: 'query',
        output: {
          encoding: 'application/json',
        },
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.routeLimit',
    defs: {
      main: {
        type: 'query',
        parameters: {
          type: 'params',
          required: ['str'],
          properties: {
            str: { type: 'string' },
          },
        },
        output: {
          encoding: 'application/json',
        },
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.routeLimitReset',
    defs: {
      main: {
        type: 'query',
        parameters: {
          type: 'params',
          required: ['count'],
          properties: {
            count: { type: 'integer' },
          },
        },
        output: {
          encoding: 'application/json',
        },
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.sharedLimitOne',
    defs: {
      main: {
        type: 'query',
        parameters: {
          type: 'params',
          required: ['points'],
          properties: {
            points: { type: 'integer' },
          },
        },
        output: {
          encoding: 'application/json',
        },
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.sharedLimitTwo',
    defs: {
      main: {
        type: 'query',
        parameters: {
          type: 'params',
          required: ['points'],
          properties: {
            points: { type: 'integer' },
          },
        },
        output: {
          encoding: 'application/json',
        },
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.toggleLimit',
    defs: {
      main: {
        type: 'query',
        parameters: {
          type: 'params',
          properties: {
            shouldCount: { type: 'boolean' },
          },
        },
        output: {
          encoding: 'application/json',
        },
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.noLimit',
    defs: {
      main: {
        type: 'query',
        output: {
          encoding: 'application/json',
        },
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.defaultKeyLimit',
    defs: {
      main: {
        type: 'query',
        output: {
          encoding: 'application/json',
        },
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.nonExistent',
    defs: {
      main: {
        type: 'query',
        output: {
          encoding: 'application/json',
        },
      },
    },
  },
]

const it = test
  .extend('url', { scope: 'file' }, serveFixture(createRateLimitedServer))
  .extend(
    'client',
    { scope: 'file' },
    ({ url }) => new XrpcClient(url, LEXICONS),
  )
  .extend(
    'skipDefaultKeyedUrl',
    { scope: 'file' },
    serveFixture(createSkipDefaultKeyedServer),
  )
  .extend(
    'skipDefaultKeyedClient',
    { scope: 'file' },
    ({ skipDefaultKeyedUrl }) => new XrpcClient(skipDefaultKeyedUrl, LEXICONS),
  )
  .extend(
    'failingStoreUrl',
    { scope: 'file' },
    serveFixture(createFailingStoreServer),
  )
  .extend(
    'failingStoreClient',
    { scope: 'file' },
    ({ failingStoreUrl }) => new XrpcClient(failingStoreUrl, LEXICONS),
  )

function createRateLimitedServer() {
  const server = xrpcServer.createServer(LEXICONS, {
    rateLimits: {
      creator: (opts) => new MemoryRateLimiter(opts),
      bypass: ({ req, auth }) =>
        req.headers['x-ratelimit-bypass'] === 'bypass' ||
        (auth ? auth.credentials === 'trusted' : false),
      shared: [
        {
          name: 'shared-limit',
          durationMs: 5 * MINUTE,
          points: 6,
        },
      ],
      global: [
        {
          name: 'global-ip',
          durationMs: 5 * MINUTE,
          points: 100,
        },
      ],
    },
  })
  server.method('io.example.authLimit', {
    auth: ({ req }) => ({
      credentials: req.headers['x-trusted'] === 'yes' ? 'trusted' : null,
    }),
    rateLimit: {
      durationMs: 5 * MINUTE,
      points: 1,
    },
    handler: () => ({
      encoding: 'json',
      body: {},
    }),
  })
  server.method('io.example.routeLimit', {
    rateLimit: {
      durationMs: 5 * MINUTE,
      points: 5,
      calcKey: ({ params }) => params.str as string,
    },
    handler: (ctx) => ({
      encoding: 'json',
      body: ctx.params,
    }),
  })
  server.method('io.example.routeLimitReset', {
    rateLimit: {
      durationMs: 5 * MINUTE,
      points: 2,
    },
    handler: (ctx) => {
      if (ctx.params.count === 1) {
        ctx.resetRouteRateLimits()
      }

      return {
        encoding: 'json',
        body: {},
      }
    },
  })
  server.method('io.example.sharedLimitOne', {
    rateLimit: {
      name: 'shared-limit',
      calcPoints: ({ params }) => params.points as number,
    },
    handler: (ctx) => ({
      encoding: 'json',
      body: ctx.params,
    }),
  })
  server.method('io.example.sharedLimitTwo', {
    rateLimit: {
      name: 'shared-limit',
      calcPoints: ({ params }) => params.points as number,
    },
    handler: (ctx) => ({
      encoding: 'json',
      body: ctx.params,
    }),
  })
  server.method('io.example.toggleLimit', {
    rateLimit: [
      {
        durationMs: 5 * MINUTE,
        points: 5,
        calcPoints: ({ params }) => (params.shouldCount ? 1 : 0),
      },
      {
        durationMs: 5 * MINUTE,
        points: 10,
      },
    ],
    handler: (ctx) => ({
      encoding: 'json',
      body: ctx.params,
    }),
  })
  server.method('io.example.noLimit', {
    handler: () => ({
      encoding: 'json',
      body: {},
    }),
  })
  return server
}

describe('Parameters', () => {
  it('rate limits a given route', async ({ client }) => {
    const makeCall = () => client.call('io.example.routeLimit', { str: 'test' })
    for (let i = 0; i < 5; i++) {
      await makeCall()
    }
    await expect(makeCall).rejects.toThrow('Rate Limit Exceeded')
  })

  it('exposes rate limit headers to browsers (CORS)', async ({
    url: origin,
  }) => {
    const url = `${origin}/xrpc/io.example.routeLimit?str=cors-headers`

    const okRes = await fetch(url)
    await okRes.arrayBuffer()
    expect(okRes.status).toBe(200)
    expect(okRes.headers.get('ratelimit-limit')).toBe('5')
    expect(okRes.headers.get('ratelimit-remaining')).toBe('4')
    expect(okRes.headers.get('ratelimit-reset')).toBeTruthy()
    expect(okRes.headers.get('ratelimit-policy')).toBe('5;w=300')
    expect(okRes.headers.get('access-control-expose-headers')).toBe(
      'RateLimit-Limit, RateLimit-Reset, RateLimit-Remaining, RateLimit-Policy',
    )

    for (let i = 0; i < 4; i++) {
      await fetch(url).then((res) => res.arrayBuffer())
    }

    const limitedRes = await fetch(url)
    await limitedRes.arrayBuffer()
    expect(limitedRes.status).toBe(429)
    expect(limitedRes.headers.get('ratelimit-remaining')).toBe('0')
    expect(limitedRes.headers.get('retry-after')).toBeTruthy()
    expect(limitedRes.headers.get('access-control-expose-headers')).toBe(
      'RateLimit-Limit, RateLimit-Reset, RateLimit-Remaining, RateLimit-Policy, Retry-After',
    )
  })

  it('can reset route rate limits', async ({ client }) => {
    // Limit is 2.
    // Call 0 is OK (1/2).
    // Call 1 is OK (2/2), and resets the limit.
    // Call 2 is OK (1/2).
    // Call 3 is OK (2/2).
    for (let i = 0; i < 4; i++) {
      await client.call('io.example.routeLimitReset', { count: i })
    }

    // Call 4 exceeds the limit (3/2).
    await expect(
      client.call('io.example.routeLimitReset', { count: 4 }),
    ).rejects.toThrow('Rate Limit Exceeded')
  })

  it('rate limits on a shared route', async ({ client }) => {
    await client.call('io.example.sharedLimitOne', { points: 1 })
    await client.call('io.example.sharedLimitTwo', { points: 1 })
    await client.call('io.example.sharedLimitOne', { points: 2 })
    await client.call('io.example.sharedLimitTwo', { points: 2 })
    await expect(
      client.call('io.example.sharedLimitOne', { points: 1 }),
    ).rejects.toThrow('Rate Limit Exceeded')
    await expect(
      client.call('io.example.sharedLimitTwo', { points: 1 }),
    ).rejects.toThrow('Rate Limit Exceeded')
  })

  it('applies multiple rate-limits', async ({ client }) => {
    const makeCall = (shouldCount: boolean) =>
      client.call('io.example.toggleLimit', { shouldCount })
    for (let i = 0; i < 5; i++) {
      await makeCall(true)
    }
    await expect(() => makeCall(true)).rejects.toThrow('Rate Limit Exceeded')
    for (let i = 0; i < 4; i++) {
      await makeCall(false)
    }
    await expect(() => makeCall(false)).rejects.toThrow('Rate Limit Exceeded')
  })

  it('applies global limits', async ({ client }) => {
    const makeCall = () => client.call('io.example.noLimit')
    const calls: Promise<unknown>[] = []
    for (let i = 0; i < 110; i++) {
      calls.push(makeCall())
    }
    await expect(Promise.all(calls)).rejects.toThrow('Rate Limit Exceeded')
  })

  it('applies global limits to xrpc catchall', async ({ client }) => {
    const makeCall = () => client.call('io.example.nonExistent')
    await expect(makeCall()).rejects.toThrow('Rate Limit Exceeded')
  })

  it('can bypass rate limits', async ({ client }) => {
    const makeCall = () =>
      client.call(
        'io.example.noLimit',
        {},
        {},
        { headers: { 'X-RateLimit-Bypass': 'bypass' } },
      )
    const calls: Promise<unknown>[] = []
    for (let i = 0; i < 110; i++) {
      calls.push(makeCall())
    }
    await Promise.all(calls)
  })

  it('can bypass rate limits based on the auth result', async ({ client }) => {
    const makeCall = (headers: Record<string, string>) =>
      client.call('io.example.authLimit', {}, {}, { headers })
    for (let i = 0; i < 3; i++) {
      await makeCall({ 'x-trusted': 'yes' })
    }
    await expect(Promise.all([makeCall({}), makeCall({})])).rejects.toThrow(
      'Rate Limit Exceeded',
    )
  })
})

function createSkipDefaultKeyedServer() {
  const server = xrpcServer.createServer(LEXICONS, {
    rateLimits: {
      creator: (opts) => new MemoryRateLimiter(opts),
      skipDefaultKeyedRouteLimits: true,
      shared: [
        {
          name: 'shared-limit',
          durationMs: 5 * MINUTE,
          points: 2,
        },
      ],
      global: [
        {
          name: 'global-ip',
          durationMs: 5 * MINUTE,
          points: 100,
        },
      ],
    },
  })
  server.method('io.example.defaultKeyLimit', {
    rateLimit: {
      durationMs: 5 * MINUTE,
      points: 1,
    },
    handler: () => ({
      encoding: 'json',
      body: {},
    }),
  })
  server.method('io.example.routeLimit', {
    rateLimit: [
      {
        durationMs: 5 * MINUTE,
        points: 1,
      },
      {
        durationMs: 5 * MINUTE,
        points: 2,
        calcKey: ({ params }) => params.str as string,
      },
    ],
    handler: (ctx) => ({
      encoding: 'json',
      body: ctx.params,
    }),
  })
  server.method('io.example.sharedLimitOne', {
    rateLimit: {
      name: 'shared-limit',
      calcPoints: ({ params }) => params.points as number,
    },
    handler: (ctx) => ({
      encoding: 'json',
      body: ctx.params,
    }),
  })
  return server
}

describe('skipDefaultKeyedRouteLimits', () => {
  it('skips route limits without their own calcKey', async ({
    skipDefaultKeyedClient: client,
  }) => {
    for (let i = 0; i < 3; i++) {
      await client.call('io.example.defaultKeyLimit')
    }
  })

  it('applies route limits with their own calcKey', async ({
    skipDefaultKeyedClient: client,
  }) => {
    const makeCall = (str: string) =>
      client.call('io.example.routeLimit', { str })
    await makeCall('a')
    await makeCall('a')
    await expect(makeCall('a')).rejects.toThrow('Rate Limit Exceeded')
    await makeCall('b')
  })

  it('applies shared limits', async ({ skipDefaultKeyedClient: client }) => {
    await client.call('io.example.sharedLimitOne', { points: 1 })
    await client.call('io.example.sharedLimitOne', { points: 1 })
    await expect(
      client.call('io.example.sharedLimitOne', { points: 1 }),
    ).rejects.toThrow('Rate Limit Exceeded')
  })

  it('applies global limits to routes whose limits were all skipped', async ({
    skipDefaultKeyedClient: client,
  }) => {
    const makeCall = () => client.call('io.example.defaultKeyLimit')
    const calls: Promise<unknown>[] = []
    for (let i = 0; i < 110; i++) {
      calls.push(makeCall())
    }
    await expect(Promise.all(calls)).rejects.toThrow('Rate Limit Exceeded')
  })
})

function createFailingStoreServer() {
  // Every consume fails with a system error, as against a Redis that's down.
  const storeDown = {
    consume: async () => {
      throw new Error('store down')
    },
  } as unknown as RateLimiterAbstract
  const server = xrpcServer.createServer(LEXICONS, {
    rateLimits: {
      creator: (opts) => new xrpcServer.RateLimiter(storeDown, opts),
      global: [{ name: 'global-ip', durationMs: MINUTE, points: 100 }],
    },
  })
  server.method('io.example.routeLimit', {
    rateLimit: {
      durationMs: 5 * MINUTE,
      points: 1,
      calcKey: ({ params }) => params.str as string,
    },
    handler: (ctx) => ({
      encoding: 'json',
      body: ctx.params,
    }),
  })
  server.method('io.example.noLimit', {
    rateLimit: { durationMs: 5 * MINUTE, points: 1, failClosed: true },
    handler: () => ({
      encoding: 'json',
      body: {},
    }),
  })
  return server
}

describe('a failing rate-limit store', () => {
  it('lets requests through a route limit', async ({
    failingStoreClient: client,
  }) => {
    for (let i = 0; i < 3; i++) {
      await client.call('io.example.routeLimit', { str: 'a' })
    }
  })

  it('fails a route limit that asks to fail closed', async ({
    failingStoreClient: client,
  }) => {
    await expect(client.call('io.example.noLimit')).rejects.toThrow()
  })
})
