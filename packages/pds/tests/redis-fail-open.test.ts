import { once } from 'node:events'
import net from 'node:net'
import { describe, expect, onTestFinished } from 'vitest'
import { noAppViewTest } from '@atproto/dev-infra/fixtures'
import { REDIS_COMMAND_TIMEOUT_MS, getRedisClient } from '../src/redis.js'

// A Redis that completes the client's handshake (its INFO ready check) and
// then never answers another command: the case a timeout has to cover.
async function hungRedis() {
  const sockets = new Set<net.Socket>()
  const info = '# Server\r\nredis_version:7.4.1\r\n'
  const server = net.createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('data', (data) => {
      if (data.toString().toLowerCase().includes('info')) {
        socket.write(`$${Buffer.byteLength(info)}\r\n${info}\r\n`)
      }
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as net.AddressInfo
  const close = async () => {
    for (const s of sockets) s.destroy()
    await server[Symbol.asyncDispose]()
  }
  return {
    address: `127.0.0.1:${port}`,
    close,
    [Symbol.asyncDispose]: close,
  }
}

const it = noAppViewTest
  // The network's PDS talks to a redis that hangs
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  .extend('redis', { scope: 'file' }, async ({}, { onCleanup }) => {
    const redis = await hungRedis()
    onCleanup(() => redis.close())
    return redis
  })
  .extend('networkOptions', { scope: 'file' }, ({ redis }) => ({
    pds: { redisScratchAddress: redis.address, rateLimitsEnabled: true },
  }))

describe('scratch redis failures fail open', () => {
  it('the scratch client fails a command on a hung redis within its timeout', async () => {
    const redis = await hungRedis()
    onTestFinished(() => redis.close())
    const client = getRedisClient(redis.address)
    onTestFinished(() => client.disconnect())
    await once(client, 'ready')
    const start = Date.now()
    await expect(client.get('k')).rejects.toThrow(/timed out/i)
    expect(Date.now() - start).toBeLessThan(REDIS_COMMAND_TIMEOUT_MS * 3)
  })

  it('the scratch client fails a command at once when redis is unreachable', async () => {
    const redis = await hungRedis()
    const address = redis.address
    await redis.close()
    const client = getRedisClient(address)
    onTestFinished(() => client.disconnect())
    const start = Date.now()
    await expect(client.get('k')).rejects.toThrow()
    expect(Date.now() - start).toBeLessThan(REDIS_COMMAND_TIMEOUT_MS)
  })

  describe('a PDS whose redis hangs', () => {
    it('still creates accounts, writes and serves reads', async ({
      network,
    }) => {
      const sc = network.getSeedClient()
      const alice = await sc.createAccount('alice', {
        handle: 'alice.test',
        email: 'alice@test.com',
        password: 'alice-pass',
      })
      await sc.post(alice.did, 'written while redis hangs')
      const res = await network.pds
        .getAgent()
        .api.com.atproto.server.describeServer()
      expect(res.success).toBe(true)
    })
  })
})
