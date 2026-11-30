import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type AtpAgent, ids } from '@atproto/api'
import {
  type RecordRef,
  type SeedClient,
  TestNetwork,
  basicSeed,
} from '@atproto/dev-env'
import type { DidString } from '@atproto/syntax'

describe('list followed members', () => {
  let network: TestNetwork
  let agent: AtpAgent
  let sc: SeedClient
  let curateList: RecordRef
  let referenceList: RecordRef
  let modList: RecordRef

  let alice: DidString
  let bob: DidString
  let carol: DidString
  let dan: DidString
  let eve: DidString

  beforeAll(async () => {
    network = await TestNetwork.create({
      dbPostgresSchema: 'bsky_views_list_followed_members',
    })
    agent = network.bsky.getAgent()
    sc = network.getSeedClient()
    // alice follows bob, carol and dan; bob follows alice and carol; carol
    // follows alice; dan follows bob
    await basicSeed(sc)
    await sc.createAccount('eve', {
      handle: 'eve.test',
      email: 'eve@eve.com',
      password: 'hunter2',
    })
    alice = sc.dids.alice
    bob = sc.dids.bob
    carol = sc.dids.carol
    dan = sc.dids.dan
    eve = sc.dids.eve

    // duplicate follow and list item, to check members are counted once
    await sc.follow(alice, bob)

    curateList = await sc.createList(dan, 'curate list', 'curate')
    for (const member of [alice, bob, carol, dan, bob]) {
      await sc.addToList(dan, member, curateList)
    }

    referenceList = await sc.createList(bob, 'reference list', 'reference')
    for (const member of [alice, carol, dan]) {
      await sc.addToList(bob, member, referenceList)
    }
    await sc.agent.app.bsky.graph.referencelistoptout.create(
      { repo: carol },
      { subject: referenceList.uriStr, createdAt: new Date().toISOString() },
      sc.getHeaders(carol),
    )

    modList = await sc.createList(dan, 'mod list', 'mod')
    for (const member of [bob, carol]) {
      await sc.addToList(dan, member, modList)
    }
    await sc.agent.app.bsky.graph.listblock.create(
      { repo: alice },
      { subject: modList.uriStr, createdAt: new Date().toISOString() },
      sc.getHeaders(alice),
    )

    await network.processAll()
  })

  afterAll(async () => network?.close())

  const getList = async (list: RecordRef, viewer?: DidString) => {
    const { data } = await agent.app.bsky.graph.getList(
      { list: list.uriStr },
      viewer
        ? {
            headers: await network.serviceHeaders(
              viewer,
              ids.AppBskyGraphGetList,
            ),
          }
        : undefined,
    )
    return data.list
  }

  it('counts the list members the viewer follows', async () => {
    expect((await getList(curateList, alice)).viewer?.followedMembers).toBe(3)
    expect((await getList(curateList, bob)).viewer?.followedMembers).toBe(2)
    expect((await getList(curateList, dan)).viewer?.followedMembers).toBe(1)
  })

  it('is only set on the first page', async () => {
    const headers = await network.serviceHeaders(alice, ids.AppBskyGraphGetList)
    const first = await agent.app.bsky.graph.getList(
      { list: curateList.uriStr, limit: 1 },
      { headers },
    )
    expect(first.data.list.viewer?.followedMembers).toBe(3)
    expect(first.data.cursor).toBeDefined()
    const second = await agent.app.bsky.graph.getList(
      { list: curateList.uriStr, limit: 1, cursor: first.data.cursor },
      { headers },
    )
    expect(second.data.list.viewer).toBeDefined()
    expect(second.data.list.viewer?.followedMembers).toBeUndefined()
  })

  it('returns zero when the viewer follows no members', async () => {
    expect((await getList(curateList, eve)).viewer?.followedMembers).toBe(0)
  })

  it('is absent for logged-out viewers', async () => {
    const list = await getList(curateList)
    expect(list.viewer).toBeUndefined()
  })

  it('excludes opted-out reference list members for non-owners', async () => {
    expect((await getList(referenceList, alice)).viewer?.followedMembers).toBe(
      1,
    )
  })

  it('includes opted-out reference list members for the owner', async () => {
    expect((await getList(referenceList, bob)).viewer?.followedMembers).toBe(2)
  })

  it('is only set on the returned list, not on member views of it', async () => {
    // alice blocks bob and carol through this list, so their profile views
    // carry it as blockingByList
    const { data } = await agent.app.bsky.graph.getList(
      { list: modList.uriStr },
      { headers: await network.serviceHeaders(alice, ids.AppBskyGraphGetList) },
    )
    expect(data.list.viewer?.blocked).toBeDefined()
    expect(data.list.viewer?.followedMembers).toBe(2)
    expect(data.items.length).toBe(2)
    for (const item of data.items) {
      const blockingByList = item.subject.viewer?.blockingByList
      expect(blockingByList?.uri).toBe(modList.uriStr)
      expect(blockingByList?.viewer).toBeDefined()
      expect(blockingByList?.viewer?.followedMembers).toBeUndefined()
    }
  })

  it('is not set on lists from other endpoints', async () => {
    const { data } = await agent.app.bsky.graph.getLists(
      { actor: dan },
      {
        headers: await network.serviceHeaders(alice, ids.AppBskyGraphGetLists),
      },
    )
    expect(data.lists.length).toBe(2)
    for (const list of data.lists) {
      expect(list.viewer).toBeDefined()
      expect(list.viewer?.followedMembers).toBeUndefined()
    }
  })
})
