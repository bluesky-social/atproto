import { describe, expect } from 'vitest'
import { usersSeed } from '@atproto/dev-env'
import { seedTest } from '@atproto/dev-infra/fixtures'
import { app, tools } from '../src/lexicons/index.js'

const it = seedTest(async (sc) => {
  await usersSeed(sc)
  const { network } = sc
  // @NOTE TestNetwork migrates Ozone's DID after the PDS has cached it.
  await network.pds.ctx.didCache.clearEntry(network.ozone.ctx.cfg.service.did)
  await network.pds.getClient().call(
    app.bsky.actor.putPreferences,
    {
      preferences: [
        {
          $type: 'app.bsky.actor.defs#adultContentPref',
          enabled: true,
        },
      ],
    },
    { headers: sc.getHeaders(sc.dids.alice) },
  )
})

// @TODO In order to properly test this, Ozone and the user should be on
// different PDS instances.
describe('account preferences', () => {
  it('returns preferences from the PDS', async ({ network, sc }) => {
    const client = network.ozone.getClient()
    const data = await client.call(
      tools.ozone.moderation.getAccountPreferences,
      { did: sc.dids.alice },
      {
        headers: await network.ozone.modHeaders(
          tools.ozone.moderation.getAccountPreferences.$lxm,
        ),
      },
    )

    expect(data).toEqual({
      preferences: [
        {
          $type: 'app.bsky.actor.defs#adultContentPref',
          enabled: true,
        },
      ],
    })
  })
})
