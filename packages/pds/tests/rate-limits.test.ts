import { once } from 'node:events'
import { describe, expect, test } from 'vitest'
import type { AtpAgent } from '@atproto/api'
import { randomStr } from '@atproto/crypto'
import { TestNetworkNoAppView } from '@atproto/dev-env'
import type { DidString } from '@atproto/syntax'
import userSeed from './seeds/basic.js'

// Random addresses, so that their counters start fresh on every run
const randomHex = () => Math.floor(Math.random() * 0x10000).toString(16)
const randomPublicIp = () =>
  `2001:db8::${randomHex()}:${randomHex()}:${randomHex()}`
const randomPrivateIp = () =>
  `fd00::${randomHex()}:${randomHex()}:${randomHex()}`

/**
 * @returns the remaining points of the global IP limit of the client that the
 * PDS identifies, for a request carrying `xForwardedFor`
 */
const globalIpRemaining = async (agent: AtpAgent, xForwardedFor: string) => {
  const res = await agent.api.com.atproto.server.describeServer(undefined, {
    headers: { 'x-forwarded-for': xForwardedFor },
  })
  return Number(res.headers['ratelimit-remaining'])
}

// One network per describe, each with its own rate limit config
const it = test
  .extend(
    'rateLimits',
    { scope: 'file' },
    // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
    async ({}, { onCleanup }) => {
      await using stack = new AsyncDisposableStack()
      const network = stack.use(
        await TestNetworkNoAppView.create({
          pds: {
            redisScratchAddress: process.env.REDIS_HOST,
            redisScratchPassword: process.env.REDIS_PASSWORD,
            rateLimitsEnabled: true,
          },
        }),
      )
      const sc = network.getSeedClient()
      await userSeed(sc)
      const cleanup = stack.move()
      onCleanup(() => cleanup.disposeAsync())
      return { network, sc }
    },
  )
  .extend(
    'noIpRateLimits',
    { scope: 'file' },
    // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
    async ({}, { onCleanup }) => {
      await using stack = new AsyncDisposableStack()
      const network = stack.use(
        await TestNetworkNoAppView.create({
          pds: {
            redisScratchAddress: process.env.REDIS_HOST,
            redisScratchPassword: process.env.REDIS_PASSWORD,
            rateLimitsEnabled: true,
            disableIpRateLimits: true,
          },
        }),
      )
      const sc = network.getSeedClient()
      await userSeed(sc)
      const cleanup = stack.move()
      onCleanup(() => cleanup.disposeAsync())
      return { network, sc }
    },
  )
  .extend(
    'trustProxy',
    { scope: 'file' },
    // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
    async ({}, { onCleanup }) => {
      await using stack = new AsyncDisposableStack()
      const network = stack.use(
        await TestNetworkNoAppView.create({
          pds: {
            redisScratchAddress: process.env.REDIS_HOST,
            redisScratchPassword: process.env.REDIS_PASSWORD,
            rateLimitsEnabled: true,
            trustedProxies: ['loopback'],
          },
        }),
      )

      // Rate limits fail open (no headers) until the scratch Redis is connected
      const redis = network.pds.ctx.redisScratch
      if (redis && redis.status !== 'ready') await once(redis, 'ready')
      const cleanup = stack.move()
      onCleanup(() => cleanup.disposeAsync())
      return { network }
    },
  )

describe('rate limits', () => {
  it('applies a global ip limit', async ({ rateLimits: { network } }) => {
    const agent = network.pds.getAgent()
    const res = await agent.api.com.atproto.server.describeServer()
    expect(res.headers['ratelimit-limit']).toBe('3000')
  })

  it('reads the client ip from x-forwarded-for, trusting private proxies by default', async ({
    rateLimits: { network },
  }) => {
    const agent = network.pds.getAgent()
    const client = randomPublicIp()
    // Both the test client (loopback) and the private hop are trusted
    const forwarded = `${client}, ${randomPrivateIp()}`
    expect(await globalIpRemaining(agent, forwarded)).toBe(2999)
    expect(await globalIpRemaining(agent, client)).toBe(2998)
    expect(await globalIpRemaining(agent, randomPublicIp())).toBe(2999)
  })

  it('rate limits by ip', async ({ rateLimits: { network } }) => {
    const agent = network.pds.getAgent()
    const attempt = () =>
      agent.api.com.atproto.server.resetPassword({
        token: randomStr(4, 'base32'),
        password: 'asdf1234',
      })
    for (let i = 0; i < 50; i++) {
      try {
        await attempt()
      } catch (err) {
        // do nothing
      }
    }
    await expect(attempt).rejects.toThrow('Rate Limit Exceeded')
  })

  it('rate limits by a custom key', async ({ rateLimits: { network, sc } }) => {
    const agent = network.pds.getAgent()
    const { alice, bob } = sc.dids
    const attempt = () =>
      agent.api.com.atproto.server.createSession({
        identifier: sc.accounts[alice].handle,
        password: 'asdf1234',
      })
    for (let i = 0; i < 30; i++) {
      try {
        await attempt()
      } catch (err) {
        // do nothing
      }
    }
    await expect(attempt).rejects.toThrow('Rate Limit Exceeded')

    // does not rate limit for another key
    await agent.api.com.atproto.server.createSession({
      identifier: sc.accounts[bob].handle,
      password: sc.accounts[bob].password,
    })
  })
})

describe('rate limits with ip limits disabled', () => {
  it('does not apply a global ip limit', async ({
    noIpRateLimits: { network },
  }) => {
    const agent = network.pds.getAgent()
    const res = await agent.api.com.atproto.server.describeServer()
    expect(res.headers['ratelimit-limit']).toBeUndefined()
  })

  it('does not rate limit by ip', async ({ noIpRateLimits: { network } }) => {
    const agent = network.pds.getAgent()
    for (let i = 0; i < 60; i++) {
      await expect(
        agent.api.com.atproto.server.resetPassword({
          token: randomStr(4, 'base32'),
          password: 'asdf1234',
        }),
      ).rejects.toThrow('Token is invalid')
    }
  })

  it('still rate limits repo writes per account', async ({
    noIpRateLimits: { network, sc },
  }) => {
    const agent = network.pds.getAgent()
    const { alice, bob } = sc.dids
    // 200 creates cost 600 points against the 5000 point hourly limit.
    const writeBatch = (did: DidString) =>
      agent.api.com.atproto.repo.applyWrites(
        {
          repo: did,
          writes: Array.from({ length: 200 }, (_, i) => ({
            $type: 'com.atproto.repo.applyWrites#create' as const,
            collection: 'app.bsky.feed.post',
            value: {
              $type: 'app.bsky.feed.post',
              text: `post ${i}`,
              createdAt: new Date().toISOString(),
            },
          })),
        },
        { encoding: 'application/json', headers: sc.getHeaders(did) },
      )
    for (let i = 0; i < 8; i++) {
      await writeBatch(alice)
    }
    await expect(writeBatch(alice)).rejects.toThrow('Rate Limit Exceeded')

    // does not rate limit another account
    await writeBatch(bob)
  })
})

describe('rate limits with a configured trust proxy', () => {
  it('reads the client ip from x-forwarded-for set by a trusted proxy', async ({
    trustProxy: { network },
  }) => {
    const agent = network.pds.getAgent()
    const client = randomPublicIp()
    expect(await globalIpRemaining(agent, client)).toBe(2999)
    expect(await globalIpRemaining(agent, client)).toBe(2998)
  })

  it('does not trust the proxies it is not configured to trust', async ({
    trustProxy: { network },
  }) => {
    const agent = network.pds.getAgent()
    // The private hop is the client, whatever it forwarded
    const client = randomPrivateIp()
    const remaining = (spoofed: string) =>
      globalIpRemaining(agent, `${spoofed}, ${client}`)
    expect(await remaining(randomPublicIp())).toBe(2999)
    expect(await remaining(randomPublicIp())).toBe(2998)
  })
})
