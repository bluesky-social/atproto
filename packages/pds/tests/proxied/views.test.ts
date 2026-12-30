import { describe, expect } from 'vitest'
import { AtUri } from '@atproto/api'
import { networkTestWithSeed } from '../_fixtures.js'
import { forSnapshot } from '../_util.js'
import basicSeed from '../seeds/basic.js'

const it = networkTestWithSeed(async (sc) => {
  const { network } = sc
  const agent = network.pds.getAgent()
  await basicSeed(sc, { addModLabels: network.bsky })
  const { alice, bob } = sc.dids
  const listRef = await sc.createList(alice, 'test list', 'curate')
  await sc.addToList(alice, alice, listRef)
  await sc.addToList(alice, bob, listRef)
  await network.processAll()

  await agent.app.bsky.feed.generator.create(
    { repo: alice, rkey: 'all' },
    {
      did: 'did:example:feedgen',
      displayName: 'All',
      description: 'Provides all feed candidates',
      createdAt: new Date().toISOString(),
    },
    sc.getHeaders(alice),
  )
})
  // The feed generator that a test creates, for the tests after it.
  .extend('feeds', { scope: 'file' }, () => ({}) as { feedUri: string })
  // The list that a test creates, for the tests after it.
  .extend('lists', { scope: 'file' }, () => ({}) as { listUri: string })

describe('proxies view requests', () => {
  it('actor.getProfile', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice, bob } = sc.dids
    const res = await agent.app.bsky.actor.getProfile(
      {
        actor: bob,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect(forSnapshot(res.data)).toMatchSnapshot()
  })

  it('actor.getProfiles', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice, bob } = sc.dids
    const res = await agent.app.bsky.actor.getProfiles(
      {
        actors: [alice, bob],
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect(forSnapshot(res.data)).toMatchSnapshot()
  })

  it('actor.getSuggestions', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { carol } = sc.dids
    // mock some suggestions
    const suggestions = [
      { did: sc.dids.bob, order: 1 },
      { did: sc.dids.carol, order: 2 },
      { did: sc.dids.dan, order: 3 },
    ]
    await network.bsky.db.db
      .insertInto('suggested_follow')
      .values(suggestions)
      .execute()

    const res = await agent.app.bsky.actor.getSuggestions(
      {},
      {
        headers: { ...sc.getHeaders(carol) },
      },
    )
    expect(forSnapshot(res.data)).toMatchSnapshot()
    const pt1 = await agent.app.bsky.actor.getSuggestions(
      {
        limit: 1,
      },
      {
        headers: { ...sc.getHeaders(carol) },
      },
    )
    const pt2 = await agent.app.bsky.actor.getSuggestions(
      {
        cursor: pt1.data.cursor,
      },
      {
        headers: { ...sc.getHeaders(carol) },
      },
    )
    expect([...pt1.data.actors, ...pt2.data.actors]).toEqual(res.data.actors)
  })

  it('actor.searchActor', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const res = await agent.app.bsky.actor.searchActors(
      {
        term: '.test',
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    // sort because pagination is done off of did
    const sortedFull = res.data.actors.sort((a, b) =>
      a.handle > b.handle ? 1 : -1,
    )
    expect(forSnapshot(sortedFull)).toMatchSnapshot()
    const pt1 = await agent.app.bsky.actor.searchActors(
      {
        term: '.test',
        limit: 1,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    const pt2 = await agent.app.bsky.actor.searchActors(
      {
        term: '.test',
        cursor: pt1.data.cursor,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    const sortedPaginated = [...pt1.data.actors, ...pt2.data.actors].sort(
      (a, b) => (a.handle > b.handle ? 1 : -1),
    )
    expect(sortedPaginated).toEqual(sortedFull)
  })

  it('actor.searchActorTypeahead', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const res = await agent.app.bsky.actor.searchActorsTypeahead(
      {
        term: '.test',
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    const sorted = res.data.actors.sort((a, b) =>
      a.handle > b.handle ? 1 : -1,
    )
    expect(forSnapshot(sorted)).toMatchSnapshot()
  })

  it('feed.getAuthorFeed', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice, bob } = sc.dids
    const res = await agent.app.bsky.feed.getAuthorFeed(
      {
        actor: bob,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect(forSnapshot(res.data)).toMatchSnapshot()
    const pt1 = await agent.app.bsky.feed.getAuthorFeed(
      {
        actor: bob,
        limit: 1,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    const pt2 = await agent.app.bsky.feed.getAuthorFeed(
      {
        actor: bob,
        cursor: pt1.data.cursor,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect([...pt1.data.feed, ...pt2.data.feed]).toEqual(res.data.feed)
  })

  it('feed.getListFeed', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const list = Object.values(sc.lists[alice])[0].ref.uriStr
    const res = await agent.app.bsky.feed.getListFeed(
      {
        list,
      },
      {
        headers: { ...sc.getHeaders(alice), 'x-appview-proxy': 'true' },
      },
    )
    expect(forSnapshot(res.data)).toMatchSnapshot()
    const pt1 = await agent.app.bsky.feed.getListFeed(
      {
        list,
        limit: 1,
      },
      {
        headers: { ...sc.getHeaders(alice), 'x-appview-proxy': 'true' },
      },
    )
    const pt2 = await agent.app.bsky.feed.getListFeed(
      {
        list,
        cursor: pt1.data.cursor,
      },
      {
        headers: { ...sc.getHeaders(alice), 'x-appview-proxy': 'true' },
      },
    )
    expect([...pt1.data.feed, ...pt2.data.feed]).toEqual(res.data.feed)
  })

  it('feed.getLikes', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice, carol } = sc.dids
    const postUri = sc.posts[carol][0].ref.uriStr
    const res = await agent.app.bsky.feed.getLikes(
      {
        uri: postUri,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect(forSnapshot(res.data)).toMatchSnapshot()
    const pt1 = await agent.app.bsky.feed.getLikes(
      {
        uri: postUri,
        limit: 1,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    const pt2 = await agent.app.bsky.feed.getLikes(
      {
        uri: postUri,
        cursor: pt1.data.cursor,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect([...pt1.data.likes, ...pt2.data.likes]).toEqual(res.data.likes)
  })

  it('feed.getRepostedBy', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice, dan } = sc.dids
    const postUri = sc.posts[dan][1].ref.uriStr
    const res = await agent.app.bsky.feed.getRepostedBy(
      {
        uri: postUri,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect(forSnapshot(res.data)).toMatchSnapshot()
    const pt1 = await agent.app.bsky.feed.getRepostedBy(
      {
        uri: postUri,
        limit: 1,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect(pt1.data.repostedBy).toEqual(res.data.repostedBy)
    expect(pt1.data.cursor).toBeUndefined()
  })

  it('feed.getPosts', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice, bob, carol } = sc.dids
    const uris = [sc.posts[bob][0].ref.uriStr, sc.posts[carol][0].ref.uriStr]
    const res = await agent.app.bsky.feed.getPosts(
      {
        uris,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect(forSnapshot(res.data)).toMatchSnapshot()
  })

  it('feed.getTimeline', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const res = await agent.app.bsky.feed.getTimeline(
      {},
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )

    expect(forSnapshot(res.data)).toMatchSnapshot()
    const pt1 = await agent.app.bsky.feed.getTimeline(
      {
        limit: 2,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    const pt2 = await agent.app.bsky.feed.getTimeline(
      {
        cursor: pt1.data.cursor,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect([...pt1.data.feed, ...pt2.data.feed]).toEqual(res.data.feed)
  })

  // @TODO disabled during appview v2 buildout
  it('unspecced.getPopularFeedGenerators', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const res = await agent.app.bsky.unspecced.getPopularFeedGenerators(
      {},
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect(forSnapshot(res.data)).toMatchSnapshot()
  })

  it('feed.getFeedGenerator', async ({ network, sc, feeds }) => {
    const agent = network.pds.getAgent()
    const feedUri = AtUri.make(
      sc.dids.alice,
      'app.bsky.feed.generator',
      'my-feed',
    ).toString()
    feeds.feedUri = feedUri
    const gen = await network.createFeedGen({
      [feedUri]: async () => {
        return {
          encoding: 'application/json',
          body: { feed: [] },
        }
      },
    })
    await agent.app.bsky.feed.generator.create(
      { repo: sc.dids.alice, rkey: 'my-feed' },
      {
        did: gen.did,
        displayName: 'MyFeed',
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(sc.dids.alice),
    )
    await network.processAll()
    const res = await agent.app.bsky.feed.getFeedGenerator(
      { feed: feedUri },
      {
        headers: { ...sc.getHeaders(sc.dids.alice) },
      },
    )
    expect(forSnapshot(res.data)).toMatchSnapshot()
  })

  it('feed.getFeedGenerators', async ({ network, sc, feeds: { feedUri } }) => {
    const agent = network.pds.getAgent()
    const res = await agent.app.bsky.feed.getFeedGenerators(
      { feeds: [feedUri.toString()] },
      {
        headers: { ...sc.getHeaders(sc.dids.alice) },
      },
    )
    expect(forSnapshot(res.data)).toMatchSnapshot()
  })

  it('graph.getBlocks', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice, bob, carol } = sc.dids
    await sc.block(alice, bob)
    await sc.block(alice, carol)
    await network.processAll()
    const res = await agent.app.bsky.graph.getBlocks(
      {},
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect(forSnapshot(res.data)).toMatchSnapshot()
    const pt1 = await agent.app.bsky.graph.getBlocks(
      {
        limit: 1,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    const pt2 = await agent.app.bsky.graph.getBlocks(
      {
        cursor: pt1.data.cursor,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect([...pt1.data.blocks, ...pt2.data.blocks]).toEqual(res.data.blocks)
    await sc.unblock(alice, bob)
    await sc.unblock(alice, carol)
    await network.processAll()
  })

  it('graph.getFollows', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice, bob } = sc.dids
    const res = await agent.app.bsky.graph.getFollows(
      { actor: bob },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect(forSnapshot(res.data)).toMatchSnapshot()
    const pt1 = await agent.app.bsky.graph.getFollows(
      {
        actor: bob,
        limit: 1,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    const pt2 = await agent.app.bsky.graph.getFollows(
      {
        actor: bob,
        cursor: pt1.data.cursor,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect([...pt1.data.follows, ...pt2.data.follows]).toEqual(res.data.follows)
  })

  it('graph.getFollowers', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice, bob } = sc.dids
    const res = await agent.app.bsky.graph.getFollowers(
      { actor: bob },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect(forSnapshot(res.data)).toMatchSnapshot()
    const pt1 = await agent.app.bsky.graph.getFollowers(
      {
        actor: bob,
        limit: 1,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    const pt2 = await agent.app.bsky.graph.getFollowers(
      {
        actor: bob,
        cursor: pt1.data.cursor,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect([...pt1.data.followers, ...pt2.data.followers]).toEqual(
      res.data.followers,
    )
  })

  it('graph.getList', async ({ network, sc, lists }) => {
    const agent = network.pds.getAgent()
    const { alice, bob, carol } = sc.dids
    const bobList = await agent.app.bsky.graph.list.create(
      { repo: bob },
      {
        name: 'bob mutes',
        purpose: 'app.bsky.graph.defs#modlist',
        description: "bob's list of mutes",
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(bob),
    )
    const listUri = bobList.uri.toString()
    lists.listUri = listUri
    await agent.app.bsky.graph.list.create(
      { repo: bob },
      {
        name: 'another list',
        purpose: 'app.bsky.graph.defs#modlist',
        description: 'a second list',
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(bob),
    )
    await agent.app.bsky.graph.listitem.create(
      { repo: bob },
      {
        subject: alice,
        list: listUri,
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(bob),
    )
    await agent.app.bsky.graph.listitem.create(
      { repo: bob },
      {
        subject: carol,
        list: listUri,
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(bob),
    )
    await network.processAll()

    const res = await agent.app.bsky.graph.getList(
      { list: listUri },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect(forSnapshot(res.data)).toMatchSnapshot()
    const pt1 = await agent.app.bsky.graph.getList(
      {
        list: listUri,
        limit: 1,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    const pt2 = await agent.app.bsky.graph.getList(
      {
        list: listUri,
        cursor: pt1.data.cursor,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect([...pt1.data.items, ...pt2.data.items]).toEqual(res.data.items)
  })

  it('graph.getLists', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice, bob } = sc.dids
    const res = await agent.app.bsky.graph.getLists(
      { actor: bob },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect(forSnapshot(res.data)).toMatchSnapshot()
    const pt1 = await agent.app.bsky.graph.getLists(
      {
        actor: bob,
        limit: 1,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    const pt2 = await agent.app.bsky.graph.getLists(
      {
        actor: bob,
        cursor: pt1.data.cursor,
      },
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect([...pt1.data.lists, ...pt2.data.lists]).toEqual(res.data.lists)
  })

  it('graph.getListBlocks', async ({ network, sc, lists: { listUri } }) => {
    const agent = network.pds.getAgent()
    const { bob } = sc.dids
    await agent.app.bsky.graph.listblock.create(
      { repo: bob },
      {
        subject: listUri,
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(bob),
    )
    await network.processAll()
    const pt1 = await agent.app.bsky.graph.getListBlocks(
      {},
      { headers: sc.getHeaders(bob) },
    )
    expect(forSnapshot(pt1.data)).toMatchSnapshot()
    expect(pt1.data.cursor).toBeUndefined()
  })
})
