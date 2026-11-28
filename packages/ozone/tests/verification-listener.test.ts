import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { type HttpTerminator, createHttpTerminator } from 'http-terminator'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { type WebSocket, WebSocketServer } from 'ws'
import type { AppBskyGraphVerification, AtpAgent } from '@atproto/api'
import { wait } from '@atproto/common'
import { type SeedClient, TestNetwork, basicSeed } from '@atproto/dev-env'
import { forSnapshot } from './_util.js'

describe('verification-listener', () => {
  let network: TestNetwork
  let sc: SeedClient
  let adminAgent: AtpAgent
  let jetstream: WebSocketServer
  let relay: WebSocket
  let terminator: HttpTerminator

  beforeAll(async () => {
    await using stack = new AsyncDisposableStack()
    const server = createServer()
    terminator = createHttpTerminator({ server })

    await once(server.listen(0), 'listening')
    stack.defer(() => terminator.terminate())
    const jetstreamPort = (server.address() as AddressInfo).port

    jetstream = new WebSocketServer({ server })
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

    network = stack.use(
      await TestNetwork.create({
        dbPostgresSchema: 'ozone_verification_listener_test',
        ozone: {
          verifierUrl: 'http://localhost:2583',
          verifierDid: 'did:example:verifier',
          verifierPassword: 'test',
          jetstreamUrl: `ws://localhost:${jetstreamPort}`,
        },
      }),
    )
    sc = network.getSeedClient()
    await basicSeed(sc)

    adminAgent = network.pds.getAgent()
    await adminAgent.login({
      identifier: sc.accounts[sc.dids.alice].handle,
      password: sc.accounts[sc.dids.alice].password,
    })
    await network.ozone.addAdminDid(sc.dids.alice)

    relay = stack.adopt(await relayPromise, async (ws) => {
      if (ws.readyState === ws.CLOSED) return
      const closed = once(ws, 'close')
      ws.close()
      await closed
    })

    const cleanup = stack.move()
    return () => cleanup.disposeAsync()
  })

  beforeEach(async () => network.processAll())

  it('indexes new and revoked verifications', async () => {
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
