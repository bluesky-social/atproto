import { describe, expect } from 'vitest'
import { noAppViewTest, seedTest } from '@atproto/dev-infra/fixtures'
import { createServer, verifyJwt } from '@atproto/xrpc-server'
import { app } from '../../src/lexicons/index.js'
import { startServer } from '../_util.js'
import usersSeed from '../seeds/users.js'

const it = seedTest(usersSeed, noAppViewTest)
  // A mock notif service, which records the last request it got in `spy`
  .extend(
    'notifServer',
    { scope: 'file' },
    // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
    async ({}, { onCleanup }) => {
      const spy: { current: unknown } = { current: null }
      const notifServer = await createMockNotifService(spy)
      onCleanup(() => notifServer[Symbol.asyncDispose]())
      return { port: notifServer.port, spy }
    },
  )
  .extend(
    'notifDid',
    { scope: 'file' },
    async ({ network, sc, notifServer }) => {
      const plc = network.plc.getClient()
      // piggybacking existing plc did, turn it into a notif service
      const notifDid = sc.dids.dan
      await plc.updateData(notifDid, network.pds.ctx.plcRotationKey, (x) => {
        x.services['bsky_notif'] = {
          type: 'BskyNotificationService',
          endpoint: `http://localhost:${notifServer.port}`,
        }
        return x
      })
      await network.pds.ctx.idResolver.did.resolve(notifDid, true)
      return notifDid
    },
  )

describe('notif service proxy', () => {
  it('proxies registerPush to notif service.', async ({
    network,
    sc,
    notifServer: { spy },
    notifDid,
  }) => {
    const agent = network.pds.getAgent()
    await agent.api.app.bsky.notification.registerPush(
      {
        serviceDid: notifDid,
        token: 'tok1',
        platform: 'web',
        appId: 'app1',
      },
      {
        headers: sc.getHeaders(sc.dids.bob),
        encoding: 'application/json',
      },
    )
    expect(spy.current?.['input']).toEqual({
      serviceDid: notifDid,
      token: 'tok1',
      platform: 'web',
      appId: 'app1',
    })

    const auth = await verifyJwt(
      spy.current?.['jwt'] as string,
      notifDid,
      'app.bsky.notification.registerPush',
      async (did) => {
        const keypair = await network.pds.ctx.actorStore.keypair(did)
        return keypair.did()
      },
    )
    expect(auth.iss).toEqual(sc.dids.bob)
  })

  it('proxies unregisterPush to notif service.', async ({
    network,
    sc,
    notifServer: { spy },
    notifDid,
  }) => {
    const agent = network.pds.getAgent()
    await agent.api.app.bsky.notification.unregisterPush(
      {
        serviceDid: notifDid,
        token: 'tok1',
        platform: 'web',
        appId: 'app1',
      },
      {
        headers: sc.getHeaders(sc.dids.bob),
        encoding: 'application/json',
      },
    )
    expect(spy.current?.['input']).toEqual({
      serviceDid: notifDid,
      token: 'tok1',
      platform: 'web',
      appId: 'app1',
    })

    const auth = await verifyJwt(
      spy.current?.['jwt'] as string,
      notifDid,
      'app.bsky.notification.unregisterPush',
      async (did) => {
        const keypair = await network.pds.ctx.actorStore.keypair(did)
        return keypair.did()
      },
    )
    expect(auth.iss).toEqual(sc.dids.bob)
  })
})

async function createMockNotifService(ref: { current: unknown }) {
  const svc = createServer()
  svc.add(app.bsky.notification.registerPush, ({ input, req }) => {
    ref.current = {
      input: input.body,
      jwt: req.headers.authorization?.replace('Bearer ', ''),
    }
  })
  svc.add(app.bsky.notification.unregisterPush, ({ input, req }) => {
    ref.current = {
      input: input.body,
      jwt: req.headers.authorization?.replace('Bearer ', ''),
    }
  })
  return startServer(svc.router)
}
