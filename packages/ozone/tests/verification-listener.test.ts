import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createHttpTerminator } from 'http-terminator'
import { describe, expect } from 'vitest'
import { type WebSocket, WebSocketServer } from 'ws'
import type { AppBskyGraphVerification } from '@atproto/api'
import { wait } from '@atproto/common'
import { usersSeed } from '@atproto/dev-env'
import { type NetworkOptions, ozoneTestWithSeed } from './_fixtures.js'
import { forSnapshot } from './_util.js'

const it = ozoneTestWithSeed(async (sc) => {
  await usersSeed(sc)
  await sc.network.ozone.addAdminDid(sc.dids.alice)
})
  // A jetstream for the verification listener of the network to connect to.
  .extend('jetstream', { scope: 'file' }, async ({}, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()
    const server = createServer()
    const terminator = createHttpTerminator({ server })
    stack.defer(() => terminator.terminate())

    await once(server.listen(0), 'listening')
    const jetstreamPort = (server.address() as AddressInfo).port

    const jetstream = new WebSocketServer({ server })
    const relayPromise = new Promise<WebSocket>((resolve, reject) => {
      const cleanup = () => {
        jetstream.off('connection', onConnection)
        jetstream.off('error', onError)
      }

      const onConnection = (ws: WebSocket) => {
        cleanup()
        resolve(ws)
      }

      const onError = (err: Error) => {
        cleanup()
        reject(err)
      }

      jetstream.on('connection', onConnection)
      jetstream.on('error', onError)
    })
    relayPromise.catch(() => {})

    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return { port: jetstreamPort, relayPromise }
  })
  .extend(
    'networkOptions',
    { scope: 'file' },
    ({ jetstream }): NetworkOptions => ({
      ozone: {
        verifierUrl: 'http://localhost:2583',
        verifierDid: 'did:example:verifier',
        verifierPassword: 'test',
        jetstreamUrl: `ws://localhost:${jetstream.port}`,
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
  // The connection of the verification listener of `network` to jetstream.
  .extend(
    'relay',
    { scope: 'file' },
    async ({ jetstream, network: _network }, { onCleanup }) => {
      const relay = await jetstream.relayPromise
      onCleanup(async () => {
        if (relay.readyState === relay.CLOSED) return
        const closed = once(relay, 'close')
        relay.close()
        await closed
      })
      return relay
    },
  )

describe('verification-listener', () => {
  it.beforeEach(async ({ network }) => network.processAll())

  it('indexes new and revoked verifications', async ({
    network,
    sc,
    adminAgent,
    relay,
  }) => {
    const { verificationListener } = network.ozone.daemon.ctx
    const createEvent = {
      kind: 'commit',
      did: sc.dids.bob,
      time_us: 123456789,
      commit: {
        rev: 'xyz',
        operation: 'create',
        collection: 'app.bsky.graph.verification',
        rkey: 'abcdefg',
        cid: 'xyz',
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
      time_us: 123456799,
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
        cursor === 123456799 &&
        verification?.revokedAt &&
        verification.revokedBy === sc.dids.bob
      ) {
        break
      }
      if (attempt < 19) await wait(50)
    }

    expect(cursor).toEqual(123456799)
    expect(verification).toEqual(
      expect.objectContaining({
        revokedAt: expect.any(String),
        revokedBy: sc.dids.bob,
      }),
    )

    const listenerCursor = await verificationListener?.getCursor()

    expect(listenerCursor).toEqual(123456799)
    expect(forSnapshot([verification])).toMatchSnapshot()
  })
})
