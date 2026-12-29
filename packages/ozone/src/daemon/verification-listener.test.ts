import { once } from 'node:events'
import type { IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { assert, describe, expect, it, vi } from 'vitest'
import { type WebSocket, WebSocketServer } from 'ws'
import { app } from '../lexicons/index.js'
import { VerificationListener } from './verification-listener.js'

const did = 'did:plc:issuer'
const collection = app.bsky.graph.verification.$nsid
const initial = 1_798_470_000_000_000
const create = {
  kind: 'commit',
  did,
  time_us: initial + 1,
  commit: {
    collection,
    operation: 'create',
    rkey: 'first',
    cid: 'bafyreidfayvfuwqa7qlnopdjiqrxzs6blmoeu4rujcjtnci5beludirz2a',
    record: {
      $type: collection,
      subject: 'did:plc:subject',
      handle: 'example.test',
      displayName: 'Example',
      createdAt: '2026-12-28T17:00:00.000Z',
    },
  },
}
const revoke = {
  kind: 'commit',
  did,
  time_us: initial + 2,
  commit: { collection, operation: 'delete', rkey: create.commit.rkey },
}

type Store = ConstructorParameters<typeof VerificationListener>[0]

async function connect(overrides: Partial<Store>) {
  await using stack = new AsyncDisposableStack()
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  stack.defer(() => {
    for (const client of server.clients) client.terminate()
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    server.close((err) => (err ? reject(err) : resolve()))
    return promise
  })
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  const listener = new VerificationListener(
    {
      getFirehoseCursor: async () => initial,
      updateFirehoseCursor: async (cursor) => cursor,
      create: async () => [],
      markRevoked: async () => [],
      ...overrides,
    },
    `ws://127.0.0.1:${port}/subscribe`,
    [did],
  )
  async function nextConnection() {
    const [socket, req] = (await once(server, 'connection', {
      signal: AbortSignal.timeout(5000),
    })) as [WebSocket, IncomingMessage]
    assert(req.url)
    return { socket, params: new URL(req.url, 'ws://localhost').searchParams }
  }
  const first = nextConnection()
  void listener.start()
  stack.defer(() => listener.stop())
  const connection = await first
  const cleanup = stack.move()
  return {
    ...connection,
    nextConnection,
    stop: () => listener.stop(),
    [Symbol.asyncDispose]: () => cleanup.disposeAsync(),
  }
}

describe(VerificationListener, () => {
  it('resumes from the last durable write, even across successive disconnects', async () => {
    const release = Promise.withResolvers<void>()
    using checkpoint = vi.fn<Store['updateFirehoseCursor']>(async (cursor) => {
      await release.promise
      return cursor
    })
    await using stream = await connect({ updateFirehoseCursor: checkpoint })
    expect(stream.params.get('cursor')).toBe(String(initial - 5_000_000))
    try {
      stream.socket.send(JSON.stringify(create))
      await expect.poll(() => checkpoint.mock.calls).toEqual([[create.time_us]])
      const closed = once(stream.socket, 'close')
      stream.socket.close(1001)
      await closed
    } finally {
      release.resolve()
    }
    const resumed = await stream.nextConnection()
    expect(resumed.params.get('cursor')).toBe(
      String(create.time_us - 5_000_000),
    )
    expect(resumed.params.getAll('wantedDids')).toEqual([did])
    resumed.socket.send(JSON.stringify(revoke))
    resumed.socket.send(JSON.stringify(create))
    resumed.socket.send(
      JSON.stringify({ kind: 'identity', time_us: initial + 3 }),
    )
    const next = stream.nextConnection()
    resumed.socket.close(1012)
    const { params } = await next
    expect(params.get('cursor')).toBe(String(revoke.time_us - 5_000_000))
    expect(checkpoint.mock.calls).toEqual([[create.time_us], [revoke.time_us]])
  }, 10_000)

  it('keeps a failed create ahead of a buffered revocation and retries only the unsaved step', async () => {
    const writes: string[] = []
    let applied = false
    let saved = false
    await using stream = await connect({
      create: async () => {
        writes.push('create')
        if (!applied) {
          applied = true
          throw new Error('connection lost during insert')
        }
        return []
      },
      markRevoked: async () => {
        writes.push('revoke')
        return []
      },
      updateFirehoseCursor: async (cursor) => {
        writes.push(`save ${cursor}`)
        if (!saved) {
          saved = true
          throw new Error('connection lost during checkpoint')
        }
        return cursor
      },
    })
    stream.socket.send(JSON.stringify(create))
    stream.socket.send(JSON.stringify(revoke))
    await expect
      .poll(() => writes)
      .toEqual([
        'create',
        'create',
        `save ${create.time_us}`,
        `save ${create.time_us}`,
        'revoke',
        `save ${revoke.time_us}`,
      ])
  })

  it('recovers a committed checkpoint when the database reply was lost', async () => {
    let cursor = initial
    await using stream = await connect({
      getFirehoseCursor: async () => cursor,
      updateFirehoseCursor: async (next) => {
        if (cursor >= next) return cursor
        cursor = next
        throw new Error('connection lost after commit')
      },
    })
    stream.socket.send(JSON.stringify(revoke))
    const next = stream.nextConnection()
    stream.socket.close(1001)
    const { params } = await next
    expect(params.get('cursor')).toBe(String(revoke.time_us - 5_000_000))
  })

  it('does not let invalid input block the next valid event', async () => {
    using insert = vi.fn<Store['create']>().mockResolvedValue([])
    using remove = vi.fn<Store['markRevoked']>().mockResolvedValue([])
    using checkpoint = vi.fn<Store['updateFirehoseCursor']>(
      async (cursor) => cursor,
    )
    await using stream = await connect({
      create: insert,
      markRevoked: remove,
      updateFirehoseCursor: checkpoint,
    })
    for (const event of [
      { ...create, commit: { ...create.commit, cid: 'invalid\0cid' } },
      { ...create, time_us: Number.MAX_SAFE_INTEGER + 1 },
      { ...revoke, time_us: initial + 0.5 },
      { ...revoke, commit: { ...revoke.commit, rkey: undefined } },
    ]) {
      stream.socket.send(JSON.stringify(event))
    }
    for (const record of [
      {},
      { ...create.commit.record, displayName: 'bad\0name' },
    ]) {
      stream.socket.send(
        JSON.stringify({ ...create, commit: { ...create.commit, record } }),
      )
    }
    stream.socket.send(JSON.stringify(revoke))
    await expect.poll(() => checkpoint.mock.calls).toEqual([[revoke.time_us]])
    expect(insert).not.toHaveBeenCalled()
    expect(remove).toHaveBeenCalledExactlyOnceWith({
      uris: [`at://${did}/${collection}/${revoke.commit.rkey}`],
    })
  })

  it('stops during a failed revocation without advancing past it', async () => {
    using markRevoked = vi
      .fn<Store['markRevoked']>()
      .mockRejectedValue(new Error('database offline'))
    using checkpoint = vi.fn<Store['updateFirehoseCursor']>()
    await using stream = await connect({
      markRevoked,
      updateFirehoseCursor: checkpoint,
    })
    stream.socket.send(JSON.stringify(revoke))
    stream.socket.send(JSON.stringify({ ...create, time_us: initial + 3 }))
    await expect.poll(() => markRevoked.mock.calls.length).toBeGreaterThan(0)
    await stream.stop()
    expect(checkpoint).not.toHaveBeenCalled()
  })
})
