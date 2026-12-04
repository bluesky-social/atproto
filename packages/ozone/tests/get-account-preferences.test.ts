import { describe, expect, vi } from 'vitest'
import { usersSeed } from '@atproto/dev-env'
import { app, tools } from '../src/lexicons/index.js'
import { ozoneTestWithSeed } from './_fixtures.js'

const it = ozoneTestWithSeed(async (sc) => {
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
  it('rejects triage and verifier before resolving the account PDS', async ({
    network,
    sc,
  }) => {
    const client = network.ozone.getClient()
    using resolve = vi.spyOn(
      network.ozone.ctx.idResolver.did,
      'resolveAtprotoData',
    )

    const request = async () =>
      client.call(
        tools.ozone.moderation.getAccountPreferences,
        { did: sc.dids.alice },
        {
          headers: await network.ozone.modHeaders(
            tools.ozone.moderation.getAccountPreferences.$lxm,
            'triage',
          ),
        },
      )

    await expect(request()).rejects.toThrow(
      'Must be a full moderator to read account preferences',
    )
    expect(resolve.mock.calls.map(([did]) => did)).not.toContain(sc.dids.alice)

    await client.call(
      tools.ozone.team.updateMember,
      {
        did: network.ozone.triageAccnt.did,
        role: tools.ozone.team.defs.RoleVerifier,
      },
      {
        headers: await network.ozone.modHeaders(
          tools.ozone.team.updateMember.$lxm,
          'admin',
        ),
      },
    )
    try {
      await expect(request()).rejects.toThrow(
        'Must be a full moderator to read account preferences',
      )
      expect(resolve.mock.calls.map(([did]) => did)).not.toContain(
        sc.dids.alice,
      )
    } finally {
      await client.call(
        tools.ozone.team.updateMember,
        {
          did: network.ozone.triageAccnt.did,
          role: tools.ozone.team.defs.RoleTriage,
        },
        {
          headers: await network.ozone.modHeaders(
            tools.ozone.team.updateMember.$lxm,
            'admin',
          ),
        },
      )
    }
  })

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
