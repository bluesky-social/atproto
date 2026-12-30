import assert from 'node:assert'
import { describe, expect } from 'vitest'
import {
  AppBskyActorProfile,
  type AppBskyGraphGetStarterPacksWithMembership,
  asPredicate,
  ids,
} from '@atproto/api'
import { usersSeed } from '@atproto/dev-env'
import { NOTIFICATION_REASON } from '../../src/api/app/bsky/notification/constants.js'
import { app } from '../../src/lexicons/index.js'
import { networkTestWithSeed } from '../_fixtures.js'
import { forSnapshot, paginateAll } from '../_util.js'

const isValidProfile = asPredicate(AppBskyActorProfile.validateRecord)

const it = networkTestWithSeed(async (sc) => {
  await usersSeed(sc)
  await sc.follow(sc.dids.alice, sc.dids.bob)
  await sc.follow(sc.dids.bob, sc.dids.alice)
})
  // @NOTE auto: tests that only read `sc` count the starter packs (and the
  // accounts) this creates.
  .extend('packs', { scope: 'file', auto: true }, async ({ network, sc }) => {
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
    const sp2 = await sc.createStarterPack(
      sc.dids.alice,
      "alice's empty starter pack",
      [],
      [],
    )
    for (const n of [1, 2, 3]) {
      const { did } = await sc.createAccount(`newskie${n}`, {
        handle: `newskie${n}.test`,
        email: `newskie${n}@test.com`,
        password: `newskie${n}-pass`,
      })
      await sc.createProfile(did, `Newskie ${n}`, 'New here', [], sp1)
    }

    await sc.createAccount('frankie', {
      handle: 'frankie.test',
      email: 'frankie@frankie.com',
      password: 'password',
    })
    await sc.createAccount('greta', {
      handle: 'greta.test',
      email: 'greta@greta.com',
      password: 'password',
    })
    const sp3 = await sc.createStarterPack(
      sc.dids.alice,
      "alice's about to get blocked starter pack",
      [sc.dids.alice, sc.dids.frankie, sc.dids.greta],
      [],
    )
    await sc.block(sc.dids.frankie, sc.dids.alice)

    const sp4 = await sc.createStarterPack(
      sc.dids.bob,
      "bob's starter pack in case you block alice",
      [sc.dids.alice, sc.dids.frankie],
      [],
    )
    await network.processAll()
    return { sp1, sp2, sp3, sp4, feedgen }
  })

describe('starter packs', () => {
  it.beforeEach(({ network }) => network.processAll())

  it('gets actor starter packs.', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { data } = await agent.api.app.bsky.graph.getActorStarterPacks({
      actor: sc.dids.alice,
    })
    expect(data.starterPacks).toHaveLength(3)
    expect(forSnapshot(data.starterPacks)).toMatchSnapshot()
  })

  it('returns a cursor only when more actor starter packs are available', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const exact = await network.bsky.ctx.dataplane.getActorStarterPacks({
      actorDid: sc.dids.alice,
      limit: 3,
    })
    expect(exact.uris).toHaveLength(3)
    expect(exact.cursor).toBe('')

    const over = await network.bsky.ctx.dataplane.getActorStarterPacks({
      actorDid: sc.dids.alice,
      limit: 2,
    })
    expect(over.uris).toHaveLength(2)
    expect(over.cursor).not.toBe('')

    const terminal = await agent.app.bsky.graph.getActorStarterPacks({
      actor: sc.dids.alice,
      limit: 3,
    })
    expect(terminal.data.starterPacks).toHaveLength(3)
    expect(terminal.data.cursor).toBeUndefined()

    const trimmed = await agent.app.bsky.graph.getActorStarterPacks({
      actor: sc.dids.alice,
      limit: 2,
    })
    expect(trimmed.data.starterPacks).toHaveLength(2)
    expect(trimmed.data.cursor).toBeDefined()
  })

  it('gets starter pack used on profile detail', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { data: profile } = await agent.api.app.bsky.actor.getProfile({
      actor: sc.dids.newskie1,
    })
    expect(forSnapshot(profile.joinedViaStarterPack)).toMatchSnapshot()
  })

  it('gets starter pack details', async ({ network, packs: { sp1 } }) => {
    const agent = network.bsky.getAgent()
    const {
      data: { starterPack },
    } = await agent.api.app.bsky.graph.getStarterPack({
      // resolve w/ handle in uri
      starterPack: sp1.uriStr,
    })
    expect(forSnapshot(starterPack)).toMatchSnapshot()
  })

  it('gets starter pack details with handle in uri', async ({
    network,
    sc,
    packs: { sp1 },
  }) => {
    const agent = network.bsky.getAgent()
    const {
      data: { starterPack },
    } = await agent.api.app.bsky.graph.getStarterPack({
      // resolve w/ handle in uri
      starterPack: sp1.uriStr.replace(
        sc.dids.alice,
        sc.accounts[sc.dids.alice].handle,
      ),
    })
    expect(starterPack.uri).toBe(sp1.uriStr)
  })

  it('gets starter pack details', async ({ network, packs: { sp1, sp2 } }) => {
    const agent = network.bsky.getAgent()
    const {
      data: { starterPacks },
    } = await agent.api.app.bsky.graph.getStarterPacks({
      uris: [sp2.uriStr, sp1.uriStr],
    })
    expect(forSnapshot(starterPacks)).toMatchSnapshot()
  })

  it('generates notifications', async ({ network, sc, packs: { sp1 } }) => {
    const agent = network.bsky.getAgent()
    const {
      data: { notifications },
    } = await agent.api.app.bsky.notification.listNotifications(
      { limit: 3 }, // three most recent
      {
        headers: await network.serviceHeaders(
          sc.dids.alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )
    expect(notifications).toHaveLength(3)
    notifications.forEach((notif) => {
      expect(notif.reason).toBe(NOTIFICATION_REASON.STARTERPACK_JOINED)
      expect(notif.reasonSubject).toBe(sp1.uriStr)
      expect(notif.uri).toMatch(/\/app\.bsky\.actor\.profile\/self$/)
      assert(isValidProfile(notif.record), 'record is not profile')
      expect(notif.record.joinedViaStarterPack?.uri).toBe(sp1.uriStr)
    })
    expect(forSnapshot(notifications)).toMatchSnapshot()
  })

  it('hydrates starter packs in follow notifications', async ({
    network,
    sc,
    packs: { sp1, sp2 },
  }) => {
    const agent = network.bsky.getAgent()
    const followViaStarterPack = await sc.follow(
      sc.dids.newskie1,
      sc.dids.bob,
      { via: sp1.raw },
    )
    const followWithoutVia = await sc.follow(sc.dids.newskie2, sc.dids.bob)
    const followWithoutAttribution = await sc.follow(
      sc.dids.newskie3,
      sc.dids.bob,
      { via: sp1.raw },
    )
    await network.processAll()

    await network.bsky.db.db
      .updateTable('notification')
      .set({ reasonSubject: sp2.uriStr })
      .where('recordUri', '=', followViaStarterPack.uriStr)
      .execute()

    const {
      data: { notifications },
    } = await agent.api.app.bsky.notification.listNotifications(
      { reasons: [NOTIFICATION_REASON.FOLLOW] },
      {
        headers: await network.serviceHeaders(
          sc.dids.bob,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )

    const viaStarterPackNotif = notifications.find(
      (notif) => notif.uri === followViaStarterPack.uriStr,
    )
    const withoutViaNotif = notifications.find(
      (notif) => notif.uri === followWithoutVia.uriStr,
    )
    const withoutAttributionNotif = notifications.find(
      (notif) => notif.uri === followWithoutAttribution.uriStr,
    )
    assert(viaStarterPackNotif)
    assert(withoutViaNotif)
    assert(withoutAttributionNotif)

    expect(viaStarterPackNotif.record).toMatchObject({ via: sp1.raw })
    expect(viaStarterPackNotif.starterPack).toMatchObject({ uri: sp2.uriStr })
    expect(withoutViaNotif.starterPack).toBeUndefined()
    expect(withoutAttributionNotif.starterPack).toBeUndefined()

    const grouped =
      await agent.api.app.bsky.notification.getGroupedNotifications(
        {},
        {
          headers: await network.serviceHeaders(
            sc.dids.bob,
            ids.AppBskyNotificationGetGroupedNotifications,
          ),
        },
      )
    const followGroup = grouped.data.groups
      .map(({ kind }) => kind)
      .find((kind) =>
        app.bsky.notification.getGroupedNotifications.followGroup.$matches(
          kind,
        ),
      )
    assert(followGroup)
    const groupedItems = followGroup.items
    expect(
      groupedItems.find(({ actor }) => actor === sc.dids.newskie1)?.starterPack,
    ).toBe(sp2.uriStr)
    const withoutAttributionItem = groupedItems.find(
      ({ actor }) => actor === sc.dids.newskie3,
    )
    assert(withoutAttributionItem)
    expect(withoutAttributionItem.starterPack).toBeUndefined()
  })

  it('does not include users with creator block relationship in list sample for non-creator, in-list viewers', async ({
    network,
    sc,
    packs: { sp3 },
  }) => {
    const agent = network.bsky.getAgent()
    const view = await agent.api.app.bsky.graph.getStarterPack(
      {
        starterPack: sp3.uriStr,
      },
      {
        headers: await network.serviceHeaders(
          sc.dids.frankie,
          ids.AppBskyGraphGetStarterPack,
        ),
      },
    )
    expect(view.data.starterPack.listItemsSample?.length).toBe(2)
    expect(forSnapshot(view.data.starterPack.listItemsSample)).toMatchSnapshot()
  })

  it('does not include users with creator block relationship in list sample for non-creator, not-in-list viewers', async ({
    network,
    sc,
    packs: { sp3 },
  }) => {
    const agent = network.bsky.getAgent()
    const view = await agent.api.app.bsky.graph.getStarterPack(
      {
        starterPack: sp3.uriStr,
      },
      {
        headers: await network.serviceHeaders(
          sc.dids.bob,
          ids.AppBskyGraphGetStarterPack,
        ),
      },
    )
    expect(view.data.starterPack.listItemsSample?.length).toBe(2)
    expect(forSnapshot(view.data.starterPack.listItemsSample)).toMatchSnapshot()
  })

  it('does not include users with creator block relationship in list sample for signed-out viewers', async ({
    network,
    packs: { sp3 },
  }) => {
    const agent = network.bsky.getAgent()
    const view = await agent.api.app.bsky.graph.getStarterPack({
      starterPack: sp3.uriStr,
    })
    expect(view.data.starterPack.listItemsSample?.length).toBe(2)
    expect(forSnapshot(view.data.starterPack.listItemsSample)).toMatchSnapshot()
  })

  it('does include users with creator block relationship in list sample for creator', async ({
    network,
    sc,
    packs: { sp3 },
  }) => {
    const agent = network.bsky.getAgent()
    const view = await agent.api.app.bsky.graph.getStarterPack(
      { starterPack: sp3.uriStr },
      {
        headers: await network.serviceHeaders(
          sc.dids.alice,
          ids.AppBskyGraphGetStarterPack,
        ),
      },
    )
    expect(view.data.starterPack.listItemsSample?.length).toBe(3)
    expect(forSnapshot(view.data.starterPack.listItemsSample)).toMatchSnapshot()
  })

  describe('searchStarterPacks', () => {
    it('returns a cursor only when more starter packs are available', async ({
      network,
    }) => {
      const agent = network.bsky.getAgent()
      const exact = await network.bsky.ctx.dataplane.searchStarterPacks({
        term: 'starter',
        limit: 4,
      })
      expect(exact.uris).toHaveLength(4)
      expect(exact.cursor).toBe('')

      const over = await network.bsky.ctx.dataplane.searchStarterPacks({
        term: 'starter',
        limit: 3,
      })
      expect(over.uris).toHaveLength(3)
      expect(over.cursor).not.toBe('')

      const terminal = await agent.app.bsky.graph.searchStarterPacks({
        q: 'starter',
        limit: 4,
      })
      expect(terminal.data.starterPacks).toHaveLength(4)
      expect(terminal.data.cursor).toBeUndefined()

      const trimmed = await agent.app.bsky.graph.searchStarterPacks({
        q: 'starter',
        limit: 3,
      })
      expect(trimmed.data.starterPacks).toHaveLength(3)
      expect(trimmed.data.cursor).toBeDefined()
    })

    it('searches starter packs and returns paginated', async ({
      network,
      packs: { sp1, sp2, sp3, sp4 },
    }) => {
      const agent = network.bsky.getAgent()
      const { data: page0 } = await agent.app.bsky.graph.searchStarterPacks({
        q: 'starter',
        limit: 3,
      })

      expect(page0.starterPacks).toMatchObject([
        expect.objectContaining({ uri: sp4.uriStr }),
        expect.objectContaining({ uri: sp3.uriStr }),
        expect.objectContaining({ uri: sp2.uriStr }),
      ])

      const { data: page1 } = await agent.api.app.bsky.graph.searchStarterPacks(
        {
          q: 'starter',
          limit: 3,
          cursor: page0.cursor,
        },
      )

      expect(page1.starterPacks).toMatchObject([
        expect.objectContaining({ uri: sp1.uriStr }),
      ])
    })

    it('filters by the search term', async ({ network, packs: { sp4 } }) => {
      const agent = network.bsky.getAgent()
      const { data } = await agent.app.bsky.graph.searchStarterPacks({
        q: 'In CaSe',
        limit: 3,
      })

      expect(data.starterPacks).toMatchObject([
        expect.objectContaining({ uri: sp4.uriStr }),
      ])
    })

    it('does not include starter packs with creator block relationship for non-creator viewers', async ({
      network,
      sc,
      packs: { sp4 },
    }) => {
      const agent = network.bsky.getAgent()
      const { data } = await agent.app.bsky.graph.searchStarterPacks(
        { q: 'starter', limit: 3 },
        {
          headers: await network.serviceHeaders(
            sc.dids.frankie,
            ids.AppBskyGraphSearchStarterPacks,
          ),
        },
      )

      expect(data.starterPacks).toMatchObject([
        expect.objectContaining({ uri: sp4.uriStr }),
      ])
    })

    it('refills through an empty filtered intermediate page', async ({
      network,
      sc,
      packs: { sp4 },
    }) => {
      const agent = network.bsky.getAgent()
      const headers = await network.serviceHeaders(
        sc.dids.frankie,
        ids.AppBskyGraphSearchStarterPacks,
      )

      // Only sp4 survives the creator block, and it is already half of the
      // requested limit, so the page is served with a cursor.
      const short = await agent.app.bsky.graph.searchStarterPacks(
        { q: 'starter', limit: 2 },
        { headers },
      )
      expect(short.data.starterPacks).toMatchObject([
        expect.objectContaining({ uri: sp4.uriStr }),
      ])
      expect(short.data.cursor).toBeDefined()

      // The remaining starter packs are all filtered out, so refilling walks
      // every following page and returns nothing.
      const terminal = await agent.app.bsky.graph.searchStarterPacks(
        { q: 'starter', limit: 2, cursor: short.data.cursor },
        { headers },
      )
      expect(terminal.data.starterPacks).toEqual([])
      expect(terminal.data.cursor).toBeUndefined()
    })
  })

  describe('searchStarterPacksV2', () => {
    it('returns a cursor only when more starter packs are available', async ({
      network,
    }) => {
      const agent = network.bsky.getAgent()
      const exact = await network.bsky.ctx.dataplane.searchStarterPacksV2({
        params: { query: 'starter', limit: 4 },
      })
      expect(exact.starterPacks).toHaveLength(4)
      expect(exact.pageInfo?.cursor).toBe('')

      const over = await network.bsky.ctx.dataplane.searchStarterPacksV2({
        params: { query: 'starter', limit: 3 },
      })
      expect(over.starterPacks).toHaveLength(3)
      expect(over.pageInfo?.cursor).not.toBe('')

      const terminal = await agent.app.bsky.graph.searchStarterPacksV2({
        q: 'starter',
        limit: 4,
      })
      expect(terminal.data.starterPacks).toHaveLength(4)
      expect(terminal.data.cursor).toBeUndefined()

      const trimmed = await agent.app.bsky.graph.searchStarterPacksV2({
        q: 'starter',
        limit: 3,
      })
      expect(trimmed.data.starterPacks).toHaveLength(3)
      expect(trimmed.data.cursor).toBeDefined()
    })

    it('returns fully hydrated starter pack views', async ({
      network,
      sc,
      packs: { sp1, feedgen },
    }) => {
      const agent = network.bsky.getAgent()
      const { data } = await agent.app.bsky.graph.searchStarterPacksV2({
        q: 'starter',
        limit: 10,
      })

      expect(data.starterPacks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            uri: sp1.uriStr,
            feeds: [expect.objectContaining({ uri: feedgen.uriStr })],
            list: expect.objectContaining({ listItemCount: 3 }),
            listItemsSample: expect.arrayContaining([
              expect.objectContaining({
                subject: expect.objectContaining({ did: sc.dids.bob }),
              }),
              expect.objectContaining({
                subject: expect.objectContaining({ did: sc.dids.carol }),
              }),
              expect.objectContaining({
                subject: expect.objectContaining({ did: sc.dids.dan }),
              }),
            ]),
          }),
        ]),
      )
    })

    it('does not include starter packs with creator block relationships', async ({
      network,
      sc,
      packs: { sp4 },
    }) => {
      const agent = network.bsky.getAgent()
      const { data } = await agent.app.bsky.graph.searchStarterPacksV2(
        { q: 'starter', limit: 10 },
        {
          headers: await network.serviceHeaders(
            sc.dids.frankie,
            ids.AppBskyGraphSearchStarterPacksV2,
          ),
        },
      )

      expect(data.starterPacks).toHaveLength(1)
      expect(data.starterPacks).toMatchObject([
        expect.objectContaining({ uri: sp4.uriStr }),
      ])
    })

    it('refills through an empty filtered intermediate page', async ({
      network,
      sc,
      packs: { sp4 },
    }) => {
      const agent = network.bsky.getAgent()
      const headers = await network.serviceHeaders(
        sc.dids.frankie,
        ids.AppBskyGraphSearchStarterPacksV2,
      )

      // Only sp4 survives the creator block, and it is already half of the
      // requested limit, so the page is served with a cursor.
      const short = await agent.app.bsky.graph.searchStarterPacksV2(
        { q: 'starter', limit: 2 },
        { headers },
      )
      expect(short.data.starterPacks).toMatchObject([
        expect.objectContaining({ uri: sp4.uriStr }),
      ])
      expect(short.data.cursor).toBeDefined()

      // The remaining starter packs are all filtered out, so refilling walks
      // every following page and returns nothing.
      const terminal = await agent.app.bsky.graph.searchStarterPacksV2(
        { q: 'starter', limit: 2, cursor: short.data.cursor },
        { headers },
      )
      expect(terminal.data.starterPacks).toEqual([])
      expect(terminal.data.cursor).toBeUndefined()
    })
  })

  describe('starter pack membership', () => {
    const membershipsUris = (
      lwms: AppBskyGraphGetStarterPacksWithMembership.StarterPackWithMembership[],
    ): string[] =>
      lwms
        .map((spwm) => spwm.listItem?.uri)
        .filter((li): li is string => typeof li === 'string')

    it('returns all SPs by the user', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const view = await agent.app.bsky.graph.getStarterPacksWithMembership(
        { actor: sc.dids.bob },
        {
          headers: await network.serviceHeaders(
            sc.dids.alice,
            ids.AppBskyGraphGetStarterPacksWithMembership,
          ),
        },
      )
      expect(view.data.starterPacksWithMembership.length).toBe(3)
    })

    it('finds self membership', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const view = await agent.app.bsky.graph.getStarterPacksWithMembership(
        { actor: sc.dids.alice },
        {
          headers: await network.serviceHeaders(
            sc.dids.alice,
            ids.AppBskyGraphGetStarterPacksWithMembership,
          ),
        },
      )

      expect(view.data.starterPacksWithMembership.length).toBe(3)
      const memberships = membershipsUris(view.data.starterPacksWithMembership)
      expect(memberships.length).toBe(1)
    })

    it(`finds other user's membership`, async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const view = await agent.app.bsky.graph.getStarterPacksWithMembership(
        { actor: sc.dids.bob },
        {
          headers: await network.serviceHeaders(
            sc.dids.alice,
            ids.AppBskyGraphGetStarterPacksWithMembership,
          ),
        },
      )

      expect(view.data.starterPacksWithMembership.length).toBe(3)
      const memberships = membershipsUris(view.data.starterPacksWithMembership)
      expect(memberships.length).toBe(1)
    })

    it('finds that user has no memberships', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      // @NOTE: dan is not in bob's SP.
      const view = await agent.app.bsky.graph.getStarterPacksWithMembership(
        { actor: sc.dids.dan },
        {
          headers: await network.serviceHeaders(
            sc.dids.bob,
            ids.AppBskyGraphGetStarterPacksWithMembership,
          ),
        },
      )

      expect(view.data.starterPacksWithMembership.length).toBe(1)
      const memberships = membershipsUris(view.data.starterPacksWithMembership)
      expect(memberships.length).toBe(0)
    })

    it('finds empty list of SPs if user has none', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const view = await agent.app.bsky.graph.getStarterPacksWithMembership(
        { actor: sc.dids.bob },
        {
          headers: await network.serviceHeaders(
            sc.dids.carol,
            ids.AppBskyGraphGetStarterPacksWithMembership,
          ),
        },
      )

      expect(view.data.starterPacksWithMembership.length).toBe(0)
    })

    it('paginates SPs with memberships', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const viewer = sc.dids.alice
      const actor = sc.dids.bob

      const results = (
        out: AppBskyGraphGetStarterPacksWithMembership.OutputSchema[],
      ) => out.flatMap((res) => res.starterPacksWithMembership)
      const paginator = async (cursor?: string) => {
        const res = await agent.app.bsky.graph.getStarterPacksWithMembership(
          { actor, limit: 2, cursor },
          {
            headers: await network.serviceHeaders(
              viewer,
              ids.AppBskyGraphGetStarterPacksWithMembership,
            ),
          },
        )
        return res.data
      }

      const paginatedAll = await paginateAll(paginator)
      paginatedAll.forEach((res) =>
        expect(res.starterPacksWithMembership.length).toBeLessThanOrEqual(2),
      )

      const full = await agent.app.bsky.graph.getStarterPacksWithMembership(
        { actor },
        {
          headers: await network.serviceHeaders(
            viewer,
            ids.AppBskyGraphGetStarterPacksWithMembership,
          ),
        },
      )
      expect(full.data.starterPacksWithMembership.length).toBe(3)

      const sortedFull = results([full.data]).sort((a, b) =>
        a.starterPack.uri > b.starterPack.uri ? 1 : -1,
      )
      const sortedPaginated = results(paginatedAll).sort((a, b) =>
        a.starterPack.uri > b.starterPack.uri ? 1 : -1,
      )
      expect(sortedPaginated).toEqual(sortedFull)
    })

    it('returns a cursor only when more actor starter packs are available', async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const headers = await network.serviceHeaders(
        sc.dids.alice,
        ids.AppBskyGraphGetStarterPacksWithMembership,
      )
      const terminal = await agent.app.bsky.graph.getStarterPacksWithMembership(
        { actor: sc.dids.bob, limit: 3 },
        { headers },
      )
      expect(terminal.data.starterPacksWithMembership).toHaveLength(3)
      expect(terminal.data.cursor).toBeUndefined()

      const trimmed = await agent.app.bsky.graph.getStarterPacksWithMembership(
        { actor: sc.dids.bob, limit: 2 },
        { headers },
      )
      expect(trimmed.data.starterPacksWithMembership).toHaveLength(2)
      expect(trimmed.data.cursor).toBeDefined()
    })
  })
})
