import { describe, expect } from 'vitest'
import { ids } from '@atproto/api'
import { usersTest } from '@atproto/dev-infra/fixtures'

const it = usersTest

describe('profile views w/ debug field', () => {
  it.beforeEach(({ network }) => network.processAll())
  it.afterEach(({ network }) => {
    network.bsky.ctx.cfg.debugFieldAllowedDids.clear()
  })

  it(`does not include debug field for unauthed requests`, async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    network.bsky.ctx.cfg.debugFieldAllowedDids.add(sc.dids.bob)

    const { data: profile } = await agent.api.app.bsky.actor.getProfile({
      actor: sc.dids.alice,
    })

    expect(profile.debug).not.toBeDefined()
  })

  it(`includes debug field for configured user`, async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    network.bsky.ctx.cfg.debugFieldAllowedDids.add(sc.dids.bob)

    const { data: profile } = await agent.api.app.bsky.actor.getProfile(
      { actor: sc.dids.alice },
      {
        headers: await network.serviceHeaders(
          sc.dids.bob,
          ids.AppBskyActorGetProfile,
        ),
      },
    )

    expect(profile.debug).toBeDefined()
    expect(typeof profile.debug).toBe('object')
  })

  it(`doesn't include debug field for other users`, async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    network.bsky.ctx.cfg.debugFieldAllowedDids.add(sc.dids.carol)

    const { data: profile } = await agent.api.app.bsky.actor.getProfile(
      { actor: sc.dids.alice },
      {
        headers: await network.serviceHeaders(
          sc.dids.bob,
          ids.AppBskyActorGetProfile,
        ),
      },
    )

    expect(profile.debug).not.toBeDefined()
  })
})
