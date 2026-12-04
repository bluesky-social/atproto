import { describe, expect } from 'vitest'
import {
  type AppBskyGraphGetLists,
  type AppBskyGraphGetListsWithMembership,
  ids,
} from '@atproto/api'
import { usersSeed } from '@atproto/dev-env'
import { networkTestWithSeed } from '../_fixtures.js'
import { forSnapshot, paginateAll } from '../_util.js'

const it = networkTestWithSeed(async (sc) => {
  await usersSeed(sc)
  await sc.createAccount('eve', {
    handle: 'eve.test',
    email: 'eve@eve.com',
    password: 'hunter2',
  })
  await sc.createAccount('frankie', {
    handle: 'frankie.test',
    email: 'frankie@frankie.com',
    password: '2hunter2real',
  })
  await sc.createAccount('greta', {
    handle: 'greta.test',
    email: 'greta@greta.com',
    password: 'hunter4real',
  })

  const newRefList = await sc.createList(sc.dids.eve, 'ref0', 'reference')
  await sc.addToList(sc.dids.eve, sc.dids.eve, newRefList)
  await sc.addToList(sc.dids.eve, sc.dids.bob, newRefList)
  await sc.addToList(sc.dids.eve, sc.dids.frankie, newRefList)

  const newCurList = await sc.createList(sc.dids.eve, 'cur0', 'curate')
  await sc.createList(sc.dids.eve, 'cur1', 'curate')
  await sc.createList(sc.dids.eve, 'cur2', 'curate')
  await sc.addToList(sc.dids.eve, sc.dids.eve, newCurList)
  await sc.addToList(sc.dids.eve, sc.dids.bob, newCurList)
  await sc.addToList(sc.dids.eve, sc.dids.frankie, newCurList)

  const newBlockList = await sc.createList(sc.dids.eve, 'mod0', 'mod')
  await sc.createList(sc.dids.eve, 'mod1', 'mod')
  await sc.createList(sc.dids.eve, 'mod2', 'mod')
  await sc.addToList(sc.dids.eve, sc.dids.frankie, newBlockList)
  await sc.addToList(sc.dids.eve, sc.dids.greta, newBlockList)

  await sc.block(sc.dids.frankie, sc.dids.greta)
  await sc.block(sc.dids.frankie, sc.dids.eve)
})
  // The uris of eve's lists ref0, cur0 and mod0, which the seed created in this
  // order, and of their items.
  .extend('lists', { scope: 'file' }, ({ sc }) => {
    const { eve, frankie, greta } = sc.dids
    const [refList, curList, , , modList] = Object.values(sc.lists[eve])
    return {
      blockList: modList.ref.uriStr,
      curateList: curList.ref.uriStr,
      referenceList: refList.ref.uriStr,
      eveListItemCur: curList.items[eve].uriStr,
      frankieListItemCur: curList.items[frankie].uriStr,
      frankieListItemMod: modList.items[frankie].uriStr,
      gretaListItemMod: modList.items[greta].uriStr,
    }
  })

describe('bsky actor likes feed views', () => {
  it.beforeEach(({ network }) => network.processAll())

  it('getActorLists only returns a cursor when another raw row exists', async ({
    network,
    sc,
  }) => {
    const { eve } = sc.dids
    const exact = await network.bsky.ctx.dataplane.getActorLists({
      actorDid: eve,
      limit: 7,
    })
    const nonterminal = await network.bsky.ctx.dataplane.getActorLists({
      actorDid: eve,
      limit: 2,
    })
    expect(exact.listUris).toHaveLength(7)
    expect(exact.cursor).toBe('')
    expect(nonterminal.listUris).toHaveLength(2)
    expect(nonterminal.cursor).not.toBe('')
  })

  it('getListMembers only returns a cursor when another raw row exists', async ({
    network,
    lists: { curateList },
  }) => {
    const exact = await network.bsky.ctx.dataplane.getListMembers({
      listUri: curateList,
      limit: 3,
    })
    const nonterminal = await network.bsky.ctx.dataplane.getListMembers({
      listUri: curateList,
      limit: 2,
    })
    expect(exact.listitems).toHaveLength(3)
    expect(exact.cursor).toBe('')
    expect(nonterminal.listitems).toHaveLength(2)
    expect(nonterminal.cursor).not.toBe('')
  })

  it('counts the lists of an actor without posts or follows', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { eve } = sc.dids
    const { data } = await agent.app.bsky.actor.getProfile({ actor: eve })
    expect(data.postsCount).toBe(0)
    expect(data.followsCount).toBe(0)
    expect(data.associated?.lists).toBe(7)
  })

  it('does not include reference lists in getActorLists', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { eve } = sc.dids
    const view = await agent.app.bsky.graph.getLists({
      actor: eve,
    })
    expect(view.data.lists.length).toBe(6)
    expect(forSnapshot(view.data.lists)).toMatchSnapshot()
  })

  it('supports using a handle as getList actor param', async ({ network }) => {
    const agent = network.bsky.getAgent()
    const view = await agent.app.bsky.graph.getLists({
      actor: 'eve.test',
    })
    expect(view.data.lists.length).toBe(6)
    expect(forSnapshot(view.data.lists)).toMatchSnapshot()
  })

  it('allows filtering by list purpose', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { eve } = sc.dids
    const viewCurate = await agent.app.bsky.graph.getLists({
      actor: eve,
      purposes: ['curatelist'],
    })
    expect(viewCurate.data.lists.length).toBe(3)

    const viewMod = await agent.app.bsky.graph.getLists({
      actor: eve,
      purposes: ['modlist'],
    })
    expect(viewMod.data.lists.length).toBe(3)

    const viewAll = await agent.app.bsky.graph.getLists({
      actor: eve,
      purposes: ['curatelist', 'modlist'],
    })
    expect(viewAll.data.lists.length).toBe(6)
  })

  it.for([
    { expected: 6, purposes: [] },
    { expected: 6, purposes: ['curatelist', 'modlist'] },
    { expected: 3, purposes: ['curatelist'] },
    { expected: 3, purposes: ['modlist'] },
    { expected: 0, purposes: ['referencelist'] }, // not supported on getLists.
  ])(
    'paginates for purposes filter: $purposes',
    async ({ expected, purposes }, { network, sc }) => {
      const agent = network.bsky.getAgent()
      const { eve } = sc.dids
      const results = (out: AppBskyGraphGetLists.OutputSchema[]) =>
        out.flatMap((res) => res.lists)
      const paginator = async (cursor?: string) => {
        const res = await agent.app.bsky.graph.getLists(
          { actor: eve, purposes, limit: 2, cursor },
          {
            headers: await network.serviceHeaders(
              eve,
              ids.AppBskyGraphGetLists,
            ),
          },
        )
        return res.data
      }

      const paginatedAll = await paginateAll(paginator)
      paginatedAll.forEach((res) =>
        expect(res.lists.length).toBeLessThanOrEqual(2),
      )
      expect(paginatedAll.at(-1)?.cursor).toBeUndefined()
      if (expected > 2) {
        expect(paginatedAll[0].lists.length).toBeGreaterThan(0)
        expect(paginatedAll[0].cursor).toBeDefined()
      }

      const full = await agent.app.bsky.graph.getLists(
        { actor: eve, purposes },
        {
          headers: await network.serviceHeaders(eve, ids.AppBskyGraphGetLists),
        },
      )
      expect(full.data.lists.length).toBe(expected)

      const sortedFull = results([full.data]).sort((a, b) =>
        a.uri > b.uri ? 1 : -1,
      )
      const sortedPaginated = results(paginatedAll).sort((a, b) =>
        a.uri > b.uri ? 1 : -1,
      )
      expect(sortedPaginated).toEqual(sortedFull)
    },
  )

  it('does not include users with creator block relationship in reference lists for non-creator, in-list viewers', async ({
    network,
    sc,
    lists: { curateList, referenceList },
  }) => {
    const agent = network.bsky.getAgent()
    const { frankie } = sc.dids
    const curView = await agent.app.bsky.graph.getList(
      {
        list: curateList,
      },
      {
        headers: await network.serviceHeaders(frankie, ids.AppBskyGraphGetList),
      },
    )
    expect(curView.data.items.length).toBe(2)
    expect(forSnapshot(curView.data.items)).toMatchSnapshot()

    const refView = await agent.app.bsky.graph.getList(
      { list: referenceList, limit: 3 },
      {
        headers: await network.serviceHeaders(frankie, ids.AppBskyGraphGetList),
      },
    )
    expect(refView.data.items.length).toBe(2)
    expect(refView.data.cursor).toBeUndefined()
    expect(forSnapshot(refView.data.items)).toMatchSnapshot()
  })

  it('does not include users with creator block relationship in reference lists for non-creator, not-in-list viewers', async ({
    network,
    sc,
    lists: { curateList, referenceList },
  }) => {
    const agent = network.bsky.getAgent()
    const { greta } = sc.dids
    const curView = await agent.app.bsky.graph.getList(
      {
        list: curateList,
      },
      { headers: await network.serviceHeaders(greta, ids.AppBskyGraphGetList) },
    )
    expect(curView.data.items.length).toBe(2)
    expect(forSnapshot(curView.data.items)).toMatchSnapshot()

    const refView = await agent.app.bsky.graph.getList(
      { list: referenceList },
      { headers: await network.serviceHeaders(greta, ids.AppBskyGraphGetList) },
    )
    expect(refView.data.items.length).toBe(2)
    expect(forSnapshot(refView.data.items)).toMatchSnapshot()
  })

  it('does not include users with creator block relationship in reference and curate lists for signed-out viewers', async ({
    network,
    lists: { curateList, referenceList },
  }) => {
    const agent = network.bsky.getAgent()
    const curView = await agent.app.bsky.graph.getList({
      list: curateList,
    })
    expect(curView.data.items.length).toBe(2)
    expect(forSnapshot(curView.data.items)).toMatchSnapshot()

    const refView = await agent.app.bsky.graph.getList({
      list: referenceList,
    })
    expect(refView.data.items.length).toBe(2)
    expect(forSnapshot(refView.data.items)).toMatchSnapshot()
  })

  it('does include users with creator block relationship in reference lists for creator', async ({
    network,
    sc,
    lists: { curateList, referenceList },
  }) => {
    const agent = network.bsky.getAgent()
    const { eve } = sc.dids
    const curView = await agent.app.bsky.graph.getList(
      { list: curateList },
      { headers: await network.serviceHeaders(eve, ids.AppBskyGraphGetList) },
    )
    expect(curView.data.items.length).toBe(3)
    expect(forSnapshot(curView.data.items)).toMatchSnapshot()

    const refView = await agent.app.bsky.graph.getList(
      { list: referenceList },
      { headers: await network.serviceHeaders(eve, ids.AppBskyGraphGetList) },
    )
    expect(refView.data.items.length).toBe(3)
    expect(forSnapshot(refView.data.items)).toMatchSnapshot()
  })

  it('does return all users regardless of creator block relationship in moderation lists', async ({
    network,
    sc,
    lists: { blockList },
  }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const view = await agent.app.bsky.graph.getList(
      { list: blockList },
      { headers: await network.serviceHeaders(alice, ids.AppBskyGraphGetList) },
    )
    expect(view.data.items.length).toBe(2)
    expect(forSnapshot(view.data.items)).toMatchSnapshot()
  })

  describe('list membership', () => {
    const uriSort = (a: string, b: string) => (a > b ? 1 : -1)
    const membershipsUris = (
      lwms: AppBskyGraphGetListsWithMembership.ListWithMembership[],
    ): string[] =>
      lwms
        .map((lwm) => lwm.listItem?.uri)
        .filter((li): li is string => typeof li === 'string')
        .sort(uriSort)

    it('returns all lists by the user', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const { eve, frankie } = sc.dids
      const view = await agent.app.bsky.graph.getListsWithMembership(
        { actor: frankie },
        {
          headers: await network.serviceHeaders(
            eve,
            ids.AppBskyGraphGetListsWithMembership,
          ),
        },
      )
      expect(view.data.listsWithMembership.length).toBe(6)
    })

    it('finds self membership', async ({
      network,
      sc,
      lists: { eveListItemCur },
    }) => {
      const agent = network.bsky.getAgent()
      const { eve } = sc.dids
      const view = await agent.app.bsky.graph.getListsWithMembership(
        { actor: eve },
        {
          headers: await network.serviceHeaders(
            eve,
            ids.AppBskyGraphGetListsWithMembership,
          ),
        },
      )

      expect(view.data.listsWithMembership.length).toBe(6)
      const memberships = membershipsUris(view.data.listsWithMembership)
      const expectedMemberships = [eveListItemCur].sort(uriSort)
      expect(memberships).toEqual(expectedMemberships)
    })

    it('finds membership in curatelist and modlist if actor is in both and purpose filter includes both', async ({
      network,
      sc,
      lists: { frankieListItemCur, frankieListItemMod },
    }) => {
      const agent = network.bsky.getAgent()
      const { eve, frankie } = sc.dids
      const view = await agent.app.bsky.graph.getListsWithMembership(
        { actor: frankie },
        {
          headers: await network.serviceHeaders(
            eve,
            ids.AppBskyGraphGetListsWithMembership,
          ),
        },
      )

      expect(view.data.listsWithMembership.length).toBe(6)
      const memberships = membershipsUris(view.data.listsWithMembership)
      const expectedMemberships = [frankieListItemCur, frankieListItemMod].sort(
        uriSort,
      )
      expect(memberships).toEqual(expectedMemberships)
    })

    it('finds modlist membership filtering by modlist', async ({
      network,
      sc,
      lists: { gretaListItemMod },
    }) => {
      const agent = network.bsky.getAgent()
      const { eve, greta } = sc.dids
      const view = await agent.app.bsky.graph.getListsWithMembership(
        { actor: greta, purposes: ['modlist'] },
        {
          headers: await network.serviceHeaders(
            eve,
            ids.AppBskyGraphGetListsWithMembership,
          ),
        },
      )

      expect(view.data.listsWithMembership.length).toBe(3)
      const memberships = membershipsUris(view.data.listsWithMembership)
      const expectedMemberships = [gretaListItemMod].sort(uriSort)
      expect(memberships).toEqual(expectedMemberships)
    })

    it('does not find modlist membership filtering by curatelist', async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const { eve, greta } = sc.dids
      const view = await agent.app.bsky.graph.getListsWithMembership(
        { actor: greta, purposes: ['curatelist'] },
        {
          headers: await network.serviceHeaders(
            eve,
            ids.AppBskyGraphGetListsWithMembership,
          ),
        },
      )

      expect(view.data.listsWithMembership.length).toBe(3)
      const memberships = membershipsUris(view.data.listsWithMembership)
      expect(memberships.length).toBe(0)
    })

    it.for([
      { expected: 6, purposes: [] },
      { expected: 6, purposes: ['curatelist', 'modlist'] },
      { expected: 3, purposes: ['curatelist'] },
      { expected: 3, purposes: ['modlist'] },
      { expected: 0, purposes: ['referencelist'] }, // not supported on getLists.
    ])(
      'paginates for purposes filter: $purposes',
      async ({ expected, purposes }, { network, sc }) => {
        const agent = network.bsky.getAgent()
        const { eve } = sc.dids
        const results = (
          out: AppBskyGraphGetListsWithMembership.OutputSchema[],
        ) => out.flatMap((res) => res.listsWithMembership)
        const paginator = async (cursor?: string) => {
          const res = await agent.app.bsky.graph.getListsWithMembership(
            { actor: eve, purposes, limit: 2, cursor },
            {
              headers: await network.serviceHeaders(
                eve,
                ids.AppBskyGraphGetListsWithMembership,
              ),
            },
          )
          return res.data
        }

        const paginatedAll = await paginateAll(paginator)
        paginatedAll.forEach((res) =>
          expect(res.listsWithMembership.length).toBeLessThanOrEqual(2),
        )
        expect(paginatedAll.at(-1)?.cursor).toBeUndefined()
        if (expected > 2) {
          expect(paginatedAll[0].listsWithMembership.length).toBeGreaterThan(0)
          expect(paginatedAll[0].cursor).toBeDefined()
        }

        const full = await agent.app.bsky.graph.getListsWithMembership(
          { actor: eve, purposes },
          {
            headers: await network.serviceHeaders(
              eve,
              ids.AppBskyGraphGetListsWithMembership,
            ),
          },
        )
        expect(full.data.listsWithMembership.length).toBe(expected)

        const sortedFull = results([full.data]).sort((a, b) =>
          a.list.uri > b.list.uri ? 1 : -1,
        )
        const sortedPaginated = results(paginatedAll).sort((a, b) =>
          a.list.uri > b.list.uri ? 1 : -1,
        )
        expect(sortedPaginated).toEqual(sortedFull)
      },
    )
  })
})
