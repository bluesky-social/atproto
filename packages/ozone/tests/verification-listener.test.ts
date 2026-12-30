import { once } from 'node:events'
import type { IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { assert, describe, expect } from 'vitest'
import { type WebSocket, WebSocketServer } from 'ws'
import type { AppBskyGraphVerification } from '@atproto/api'
import { wait } from '@atproto/common'
import { usersSeed } from '@atproto/dev-env'
import { type NetworkOptions, ozoneTestWithSeed } from './_fixtures.js'
import { forSnapshot } from './_util.js'

async function nextConnection(server: WebSocketServer) {
  const [socket, request] = (await once(server, 'connection', {
    signal: AbortSignal.timeout(30_000),
  })) as [WebSocket, IncomingMessage]
  assert(request.url)
  const params = new URL(request.url, 'ws://localhost').searchParams
  return { socket, params }
}

const it = ozoneTestWithSeed(async (sc) => {
  await usersSeed(sc)
  await sc.network.ozone.addAdminDid(sc.dids.alice)
})
  // A jetstream for the verification listener of the network to connect to.
  .extend('jetstream', { scope: 'file' }, async ({}, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()
    const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    stack.defer(() => {
      for (const socket of server.clients) socket.terminate()
      const { promise, resolve, reject } = Promise.withResolvers<void>()
      server.close((err) => (err ? reject(err) : resolve()))
      return promise
    })
    await once(server, 'listening')
    const { port } = server.address() as AddressInfo
    const initial = nextConnection(server)
    initial.catch(() => {})
    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return { port, server, initial }
  })
  .extend(
    'networkOptions',
    { scope: 'file' },
    ({ jetstream }): NetworkOptions => ({
      ozone: {
        verifierUrl: 'http://localhost:2583',
        verifierDid: 'did:example:verifier',
        verifierPassword: 'test',
        jetstreamUrl: `ws://127.0.0.1:${jetstream.port}`,
      },
    }),
  )
  .extend('adminAgent', { scope: 'file' }, async ({ network, sc }) => {
    const adminAgent = network.pds.getAgent()
    await adminAgent.login({
      identifier: sc.accounts[sc.dids.alice].handle,
      password: sc.accounts[sc.dids.alice].password,
    })
    return adminAgent
  })

describe('verification-listener', () => {
  it.beforeEach(async ({ network }) => network.processAll())

  it('indexes new and revoked verifications', async ({
    network,
    sc,
    adminAgent,
    jetstream,
  }) => {
    const { socket: relay, params } = await jetstream.initial
    const { verificationListener } = network.ozone.daemon.ctx
    const start = await verificationListener?.getCursor()
    assert(start != null)
    expect(params.get('cursor')).toBe(String(start - 5_000_000))
    const createEvent = {
      kind: 'commit',
      did: sc.dids.bob,
      time_us: Date.now() * 1000 + 1,
      commit: {
        rev: 'xyz',
        operation: 'create',
        collection: 'app.bsky.graph.verification',
        rkey: 'abcdefg',
        cid: 'bafyreidfayvfuwqa7qlnopdjiqrxzs6blmoeu4rujcjtnci5beludirz2a',
        record: {
          $type: 'app.bsky.graph.verification',
          subject: sc.dids.alice,
          handle: sc.accounts[sc.dids.alice].handle,
          displayName: 'Alice',
          createdAt: new Date().toISOString(),
        } satisfies AppBskyGraphVerification.Record,
      },
    }
    const deleteEvent = {
      kind: 'commit',
      did: sc.dids.bob,
      time_us: createEvent.time_us + 10,
      commit: {
        rev: 'yza',
        operation: 'delete',
        collection: 'app.bsky.graph.verification',
        rkey: 'abcdefg',
      },
    }
    relay.send(JSON.stringify(createEvent))
    relay.send(JSON.stringify(deleteEvent))
    const verificationService = network.ozone.ctx.verificationService(
      network.ozone.ctx.db,
    )
    let cursor: number | null = null
    let verifications = (
      await adminAgent.tools.ozone.verification.listVerifications({})
    ).data.verifications
    let verification = verifications.find(
      (item) => item.issuer === sc.dids.bob && item.subject === sc.dids.alice,
    )
    for (let attempt = 0; attempt < 20; attempt++) {
      cursor = await verificationService.getFirehoseCursor()
      verifications = (
        await adminAgent.tools.ozone.verification.listVerifications({})
      ).data.verifications
      verification = verifications.find(
        (item) => item.issuer === sc.dids.bob && item.subject === sc.dids.alice,
      )
      if (
        cursor === deleteEvent.time_us &&
        verification?.revokedAt &&
        verification.revokedBy === sc.dids.bob
      ) {
        break
      }
      if (attempt < 19) await wait(50)
    }

    expect(cursor).toBe(deleteEvent.time_us)
    assert(verification)
    expect(verification).toEqual(
      expect.objectContaining({
        revokedAt: expect.any(String),
        revokedBy: sc.dids.bob,
      }),
    )

    expect(forSnapshot([verification])).toMatchSnapshot()

    const reconnect = nextConnection(jetstream.server)
    relay.close(1001, 'restarting')
    const resumed = await reconnect
    expect(resumed.params.get('cursor')).toBe(
      String(deleteEvent.time_us - 5_000_000),
    )
    expect(resumed.params.getAll('wantedCollections')).toEqual([
      deleteEvent.commit.collection,
    ])

    expect(start).toBeGreaterThan(0)
    expect(start).toBeLessThan(createEvent.time_us)

    // A second daemon racing to initialize must not skip the backlog.
    expect(
      await verificationService.initializeFirehoseCursor(deleteEvent.time_us),
    ).toBe(false)
    expect(
      await verificationService.initializeFirehoseCursor(
        deleteEvent.time_us + 1000,
      ),
    ).toBe(false)

    // A stale checkpoint write must return the durable high-water mark.
    expect(
      await verificationService.updateFirehoseCursor(createEvent.time_us),
    ).toBe(deleteEvent.time_us)

    // Replay the inclusive boundary, then a distinct event at the same time.
    const nextCreate = {
      ...createEvent,
      time_us: deleteEvent.time_us,
      commit: { ...createEvent.commit, rkey: 'second' },
    }
    const nextDelete = {
      ...deleteEvent,
      time_us: deleteEvent.time_us + 1,
      commit: { ...deleteEvent.commit, rkey: nextCreate.commit.rkey },
    }
    resumed.socket.send(JSON.stringify(deleteEvent))
    resumed.socket.send(JSON.stringify(nextCreate))
    resumed.socket.send(JSON.stringify(nextDelete))
    await expect
      .poll(() => verificationListener?.getCursor())
      .toBe(nextDelete.time_us)
    const results = await adminAgent.tools.ozone.verification.listVerifications(
      {},
    )
    const byIssuer = results.data.verifications.filter(
      (v) => v.issuer === sc.dids.bob,
    )
    expect(byIssuer).toHaveLength(2)
    expect(byIssuer.find((v) => v.uri === verification.uri)?.revokedAt).toBe(
      verification.revokedAt,
    )
    expect(byIssuer.find((v) => v.uri.endsWith('/second'))?.revokedBy).toBe(
      sc.dids.bob,
    )
  })
})
