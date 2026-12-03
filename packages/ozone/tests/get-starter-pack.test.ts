import { describe, expect } from 'vitest'
import { AtpAgent, ids } from '@atproto/api'
import { usersTest } from '@atproto/dev-infra/fixtures'
import { TAKEDOWN_LABEL } from '../src/mod-service/index.js'
import { forSnapshot } from './_util.js'

const it = usersTest
  // The app labelers of AtpAgent are shared by the worker's files.
  .extend(
    'appLabelers',
    { scope: 'file', auto: true },
    ({ network }, { onCleanup }) => {
      const { appLabelers } = AtpAgent
      AtpAgent.configure({ appLabelers: [network.ozone.ctx.cfg.service.did] })
      onCleanup(() => {
        AtpAgent.configure({ appLabelers: [...appLabelers] })
      })
    },
  )
  .extend('sp1', { scope: 'file' }, async ({ network, sc }) => {
    const feedgen = await sc.createFeedGen(
      sc.dids.alice,
      'did:web:example.com',
      "alice's feedgen",
    )
    const sp1 = await sc.createStarterPack(
      sc.dids.alice,
      "alice's starter pack",
      [sc.dids.bob, sc.dids.carol, sc.dids.dan],
      [feedgen.uriStr],
    )
    await network.processAll()
    return sp1
  })

describe('admin get starter pack view', () => {
  describe('getStarterPack()', () => {
    it('gets a starterpack by uri', async ({ network, sp1 }) => {
      const { ozone } = network
      const agent = ozone.getAgent()
      const result = await agent.api.app.bsky.graph.getStarterPack(
        { starterPack: sp1.uriStr },
        { headers: await ozone.modHeaders(ids.AppBskyGraphGetStarterPack) },
      )
      expect(forSnapshot(result.data)).toMatchSnapshot()
    })

    it('gets a starterpack while taken down', async ({ network, sc, sp1 }) => {
      const { ozone } = network
      const agent = ozone.getAgent()
      // Validate that appview returns starterpacks before takedown
      const appviewAgent = network.bsky.getAgent()
      const beforeTakedownFromAppview =
        await appviewAgent.api.app.bsky.graph.getStarterPack(
          { starterPack: sp1.uriStr },
          {
            headers: await network.serviceHeaders(
              sc.dids.alice,
              ids.AppBskyGraphGetStarterPack,
            ),
          },
        )

      expect(
        forSnapshot(beforeTakedownFromAppview.data.starterPack),
      ).toMatchSnapshot()

      await network.bsky.db.db
        .insertInto('label')
        .values({
          src: ozone.ctx.cfg.service.did,
          uri: sp1.uriStr,
          cid: sp1.cidStr,
          val: TAKEDOWN_LABEL,
          neg: false,
          cts: new Date().toISOString(),
        })
        .execute()

      const afterTakedownFromOzone =
        await agent.api.app.bsky.graph.getStarterPack(
          { starterPack: sp1.uriStr },
          { headers: await ozone.modHeaders(ids.AppBskyGraphGetStarterPack) },
        )

      // validate that ozone returns starterpacks after takedown
      expect(
        forSnapshot(afterTakedownFromOzone.data.starterPack),
      ).toMatchSnapshot()

      // validate that appview does not return starterpack after takedown
      await expect(
        appviewAgent.api.app.bsky.graph.getStarterPack(
          { starterPack: sp1.uriStr },
          {
            headers: await network.serviceHeaders(
              sc.dids.alice,
              ids.AppBskyGraphGetStarterPack,
            ),
          },
        ),
      ).rejects.toThrow('Starter pack not found')
    })
  })
})
