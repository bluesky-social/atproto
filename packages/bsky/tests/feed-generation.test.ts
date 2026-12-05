import assert from 'node:assert'
import { randomBytes } from 'node:crypto'
import * as jose from 'jose'
import { describe, expect, vi } from 'vitest'
import {
  AppBskyFeedDefs,
  type AppBskyFeedGetActorFeeds,
  type AppBskyFeedGetFeed,
  AtUri,
  XRPCError,
  ids,
} from '@atproto/api'
import { TID } from '@atproto/common'
import {
  RecordRef,
  type SeedClient,
  type TestFeedGen,
  type TestNetwork,
  basicSeed,
} from '@atproto/dev-env'
import type { SkeletonHandler, app } from '@atproto/pds'
import type { DidString } from '@atproto/syntax'
import { AuthRequiredError } from '@atproto/xrpc-server'
import { Gate } from '../src/feature-gates/gates.js'
import { networkTestWithSeed } from './_fixtures.js'
import { forSnapshot, paginateAll } from './_util.js'

const bsgJwtSecret = randomBytes(32).toString('hex')

const it = networkTestWithSeed(async (sc) => {
  const { network } = sc
  vi.spyOn(network.bsky.ctx.featureGatesClient, 'scope').mockImplementation(
    () => ({
      Gate,
      checkGate: (gate) => gate === Gate.KnownLikersFeedEnable,
      checkGates: (gates) =>
        new Map(
          gates.map((gate) => [gate, gate === Gate.KnownLikersFeedEnable]),
        ),
    }),
  )

  await basicSeed(sc)
  await network.processAll()
  const alice = sc.dids.alice
  const allUri = AtUri.make(alice, 'app.bsky.feed.generator', 'all')
  const feedUriBadPaginationLimit = AtUri.make(
    alice,
    'app.bsky.feed.generator',
    'bad-pagination-limit',
  )
  const evenUri = AtUri.make(alice, 'app.bsky.feed.generator', 'even')
  const primeUri = AtUri.make(alice, 'app.bsky.feed.generator', 'prime')

  const feedSuggestions = [
    { uri: allUri.toString(), order: 1 },
    { uri: evenUri.toString(), order: 2 },
    { uri: feedUriBadPaginationLimit.toString(), order: 3 },
    { uri: primeUri.toString(), order: 4 },
  ]
  await network.bsky.db.db
    .insertInto('suggested_feed')
    .values(feedSuggestions)
    .execute()
})
  .extend(
    'networkOptions',
    { scope: 'file' },
    {
      bsky: { searchV2OverrideHeader: 'test', bsgJwtSecret },
    },
  )
  .extend('gen', { scope: 'file' }, async ({ network, sc }, { onCleanup }) => {
    const alice = sc.dids.alice
    const allUri = AtUri.make(alice, 'app.bsky.feed.generator', 'all')
    const feedUriBadPaginationLimit = AtUri.make(
      alice,
      'app.bsky.feed.generator',
      'bad-pagination-limit',
    )
    const feedUriBadPaginationCursor = AtUri.make(
      alice,
      'app.bsky.feed.generator',
      'bad-pagination-cursor',
    )
    const emptyPageWithCursorUri = AtUri.make(
      alice,
      'app.bsky.feed.generator',
      'empty-page-with-cursor',
    )
    const evenUri = AtUri.make(alice, 'app.bsky.feed.generator', 'even')
    const primeUri = AtUri.make(alice, 'app.bsky.feed.generator', 'prime')
    const needsAuthUri = AtUri.make(
      alice,
      'app.bsky.feed.generator',
      'needs-auth',
    )
    const acceptsInteractionsUri = AtUri.make(
      alice,
      'app.bsky.feed.generator',
      'accepts-interactions',
    )
    const pinnedUri = AtUri.make(alice, 'app.bsky.feed.generator', 'pinned')
    const gen = await network.createFeedGen({
      [allUri.toString()]: feedGenHandler(sc, 'all'),
      [evenUri.toString()]: feedGenHandler(sc, 'even'),
      [feedUriBadPaginationLimit.toString()]: feedGenHandler(
        sc,
        'bad-pagination-limit',
      ),
      [feedUriBadPaginationCursor.toString()]: feedGenHandler(
        sc,
        'bad-pagination-cursor',
      ),
      [emptyPageWithCursorUri.toString()]: feedGenHandler(
        sc,
        'empty-page-with-cursor',
      ),
      [primeUri.toString()]: feedGenHandler(sc, 'prime'),
      [needsAuthUri.toString()]: feedGenHandler(sc, 'needs-auth'),
      [acceptsInteractionsUri.toString()]: feedGenHandler(
        sc,
        'accepts-interactions',
      ),
      [pinnedUri.toString()]: feedGenHandler(sc, 'pinned'),
    })
    onCleanup(() => gen.close())
    return gen
  })

describe('feed generation', () => {
  // Set by the tests that create the records.
  let feedUriAll: string
  let feedUriAllRef: RecordRef
  let feedUriEven: string
  let feedUriOdd: string // Unsupported by feed gen
  let feedUriBadPaginationLimit: string
  let feedUriBadPaginationCursor: string
  let feedUriPrime: string // Taken-down
  let feedUriPrimeRef: RecordRef
  let feedUriNeedsAuth: string
  let feedUriContentModeVideo: string
  let feedUriAcceptsInteractions: string
  let feedUriPinned: string
  let starterPackRef: { uri: string; cid: string }

  it.beforeEach(({ network }) => network.processAll())

  it('feed gen records can be created.', async ({ network, sc, gen }) => {
    const pdsAgent = network.pds.getAgent()
    const { alice } = sc.dids
    const all = await pdsAgent.api.app.bsky.feed.generator.create(
      { repo: alice, rkey: 'all' },
      {
        did: gen.did,
        displayName: 'All',
        description: 'Provides all feed candidates',
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(alice),
    )
    const even = await pdsAgent.api.app.bsky.feed.generator.create(
      { repo: alice, rkey: 'even' },
      {
        did: gen.did,
        displayName: 'Even',
        description: 'Provides even-indexed feed candidates',
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(alice),
    )
    // Unsupported by feed gen
    const odd = await pdsAgent.api.app.bsky.feed.generator.create(
      { repo: alice, rkey: 'odd' },
      {
        did: gen.did,
        displayName: 'Temp', // updated in next test
        description: 'Temp', // updated in next test
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(alice),
    )

    const badPaginationLimit =
      await pdsAgent.api.app.bsky.feed.generator.create(
        { repo: alice, rkey: 'bad-pagination-limit' },
        {
          did: gen.did,
          displayName: 'Bad Pagination Limit',
          description:
            'Provides all feed candidates, blindly ignoring pagination limit',
          createdAt: new Date().toISOString(),
        },
        sc.getHeaders(alice),
      )
    const badPaginationCursor =
      await pdsAgent.api.app.bsky.feed.generator.create(
        { repo: alice, rkey: 'bad-pagination-cursor' },
        {
          did: gen.did,
          displayName: 'Bad Pagination Cursor',
          description: 'Echoes back the same cursor it received',
          createdAt: new Date().toISOString(),
        },
        sc.getHeaders(alice),
      )

    // Taken-down
    const prime = await pdsAgent.api.app.bsky.feed.generator.create(
      { repo: alice, rkey: 'prime' },
      {
        did: gen.did,
        displayName: 'Prime',
        description: 'Provides prime-indexed feed candidates',
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(alice),
    )
    const needsAuth = await pdsAgent.api.app.bsky.feed.generator.create(
      { repo: alice, rkey: 'needs-auth' },
      {
        did: gen.did,
        displayName: 'Needs Auth',
        description: 'Provides all feed candidates when authed',
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(alice),
    )
    const contentModeVideo = await pdsAgent.api.app.bsky.feed.generator.create(
      { repo: alice, rkey: 'content-mode-video' },
      {
        did: gen.did,
        displayName: 'Content mode video',
        description: 'Has a contentMode specified',
        createdAt: new Date().toISOString(),
        contentMode: 'app.bsky.feed.defs#contentModeVideo',
      },
      sc.getHeaders(alice),
    )
    const acceptsInteraction =
      await pdsAgent.api.app.bsky.feed.generator.create(
        { repo: alice, rkey: 'accepts-interactions' },
        {
          did: gen.did,
          displayName: 'Accepts Interactions',
          description: 'Has acceptsInteractions set to true',
          acceptsInteractions: true,
          createdAt: new Date().toISOString(),
        },
        sc.getHeaders(alice),
      )
    const pinned = await pdsAgent.api.app.bsky.feed.generator.create(
      { repo: alice, rkey: 'pinned' },
      {
        did: gen.did,
        displayName: 'Pinned',
        description: 'Returns a post with skeletonReasonPin',
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(alice),
    )
    await network.processAll()
    await network.bsky.ctx.dataplane.takedownRecord({
      recordUri: prime.uri,
    })

    feedUriAll = all.uri
    feedUriAllRef = new RecordRef(all.uri, all.cid)
    feedUriEven = even.uri
    feedUriOdd = odd.uri
    feedUriBadPaginationLimit = badPaginationLimit.uri
    feedUriBadPaginationCursor = badPaginationCursor.uri
    feedUriPrime = prime.uri
    feedUriPrimeRef = new RecordRef(prime.uri, prime.cid)
    feedUriNeedsAuth = needsAuth.uri
    feedUriContentModeVideo = contentModeVideo.uri
    feedUriAcceptsInteractions = acceptsInteraction.uri
    feedUriPinned = pinned.uri
  })

  it('feed gen records can be updated', async ({ network, sc, gen }) => {
    const pdsAgent = network.pds.getAgent()
    const { alice } = sc.dids
    await pdsAgent.api.com.atproto.repo.putRecord(
      {
        repo: alice,
        collection: ids.AppBskyFeedGenerator,
        rkey: 'odd',
        record: {
          did: gen.did,
          displayName: 'Odd',
          description: 'Provides odd-indexed feed candidates',
          createdAt: new Date().toISOString(),
        },
      },
      { headers: sc.getHeaders(alice), encoding: 'application/json' },
    )
    await network.processAll()
  })

  it('getActorFeeds fetches feed generators by actor.', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    // add some likes
    await sc.like(sc.dids.bob, feedUriAllRef)
    await sc.like(sc.dids.carol, feedUriAllRef)
    await network.processAll()

    const results = (results: AppBskyFeedGetActorFeeds.OutputSchema[]) =>
      results.flatMap((res) => res.feeds)
    const paginator = async (cursor?: string) => {
      const res = await agent.api.app.bsky.feed.getActorFeeds(
        { actor: alice, cursor, limit: 2 },
        {
          headers: await network.serviceHeaders(
            sc.dids.bob,
            ids.AppBskyFeedGetActorFeeds,
          ),
        },
      )
      return res.data
    }

    const paginatedAll = results(await paginateAll(paginator))

    expect(paginatedAll.length).toEqual(9)
    expect(paginatedAll[0].uri).toEqual(feedUriOdd)
    expect(paginatedAll[1].uri).toEqual(feedUriPinned)
    expect(paginatedAll[2].uri).toEqual(feedUriAcceptsInteractions)
    expect(paginatedAll[3].uri).toEqual(feedUriContentModeVideo)
    expect(paginatedAll[4].uri).toEqual(feedUriNeedsAuth)
    expect(paginatedAll[5].uri).toEqual(feedUriBadPaginationCursor)
    expect(paginatedAll[6].uri).toEqual(feedUriBadPaginationLimit)
    expect(paginatedAll[7].uri).toEqual(feedUriEven)
    expect(paginatedAll[8].uri).toEqual(feedUriAll)
    expect(paginatedAll.map((fg) => fg.uri)).not.toContain(feedUriPrime) // taken-down
    expect(forSnapshot(paginatedAll)).toMatchSnapshot()
  })

  it('getActorFeeds returns a cursor only when more feeds are available', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const exact = await network.bsky.ctx.dataplane.getActorFeeds({
      actorDid: alice,
      limit: 10,
    })
    expect(exact.uris).toHaveLength(10)
    expect(exact.cursor).toBe('')

    const over = await network.bsky.ctx.dataplane.getActorFeeds({
      actorDid: alice,
      limit: 9,
    })
    expect(over.uris).toHaveLength(9)
    expect(over.cursor).not.toBe('')

    // The taken-down feed is filtered out, leaving 8 of the 9 requested. That
    // is already half of the limit, so the page is served with a cursor.
    const short = await agent.app.bsky.feed.getActorFeeds({
      actor: alice,
      limit: 9,
    })
    expect(short.data.feeds).toHaveLength(8)
    expect(short.data.cursor).toBeDefined()

    const terminal = await agent.app.bsky.feed.getActorFeeds({
      actor: alice,
      limit: 9,
      cursor: short.data.cursor,
    })
    expect(terminal.data.feeds).toHaveLength(1)
    expect(terminal.data.cursor).toBeUndefined()

    const trimmed = await agent.app.bsky.feed.getActorFeeds({
      actor: alice,
      limit: 8,
    })
    expect(trimmed.data.feeds).toHaveLength(7)
    expect(trimmed.data.cursor).toBeDefined()
  })

  it('embeds feed generator records in posts', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const res = await pdsAgent.api.app.bsky.feed.post.create(
      { repo: sc.dids.bob },
      {
        text: 'cool feed!',
        embed: {
          $type: 'app.bsky.embed.record',
          record: feedUriAllRef.raw,
        },
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(sc.dids.bob),
    )
    await network.processAll()
    const view = await agent.api.app.bsky.feed.getPosts(
      { uris: [res.uri] },
      {
        headers: await network.serviceHeaders(
          sc.dids.bob,
          ids.AppBskyFeedGetPosts,
        ),
      },
    )
    expect(view.data.posts.length).toBe(1)
    expect(forSnapshot(view.data.posts[0])).toMatchSnapshot()
  })

  it('does not embed taken-down feed generator records in posts', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const res = await pdsAgent.api.app.bsky.feed.post.create(
      { repo: sc.dids.bob },
      {
        text: 'weird feed',
        embed: {
          $type: 'app.bsky.embed.record',
          record: feedUriPrimeRef.raw,
        },
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(sc.dids.bob),
    )
    await network.processAll()
    const view = await agent.api.app.bsky.feed.getPosts(
      { uris: [res.uri] },
      {
        headers: await network.serviceHeaders(
          sc.dids.bob,
          ids.AppBskyFeedGetPosts,
        ),
      },
    )
    expect(view.data.posts.length).toBe(1)
    expect(forSnapshot(view.data.posts[0])).toMatchSnapshot()
  })

  it('embeds starter pack records in posts', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const listRes = await pdsAgent.api.app.bsky.graph.list.create(
      {
        repo: sc.dids.alice,
      },
      {
        name: 'awesome starter pack!',
        description: '',
        descriptionFacets: [],
        avatar: undefined,
        createdAt: new Date().toISOString(),
        purpose: 'app.bsky.graph.defs#referencelist',
      },
      sc.getHeaders(sc.dids.alice),
    )
    const starterPackRes = await pdsAgent.api.app.bsky.graph.starterpack.create(
      {
        repo: sc.dids.alice,
      },
      {
        name: 'awesome starter pack!',
        description: '',
        descriptionFacets: [],
        feeds: [],
        list: listRes.uri,
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(sc.dids.alice),
    )
    starterPackRef = {
      uri: starterPackRes.uri,
      cid: starterPackRes.cid,
    }
    const res = await pdsAgent.api.app.bsky.feed.post.create(
      { repo: sc.dids.bob },
      {
        text: 'sick starter pack!',
        embed: {
          $type: 'app.bsky.embed.record',
          record: starterPackRef,
        },
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(sc.dids.bob),
    )
    await network.processAll()
    const view = await agent.api.app.bsky.feed.getPosts(
      { uris: [res.uri] },
      {
        headers: await network.serviceHeaders(
          sc.dids.bob,
          ids.AppBskyFeedGetPosts,
        ),
      },
    )
    expect(view.data.posts.length).toBe(1)
    expect(forSnapshot(view.data.posts[0])).toMatchSnapshot()
  })

  it('does not embed taken-down starter pack records in posts', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    await network.bsky.ctx.dataplane.takedownRecord({
      recordUri: starterPackRef.uri,
    })
    const res = await pdsAgent.api.app.bsky.feed.post.create(
      { repo: sc.dids.bob },
      {
        text: 'annoying starter pack',
        embed: {
          $type: 'app.bsky.embed.record',
          record: starterPackRef,
        },
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(sc.dids.bob),
    )
    await network.processAll()
    const view = await agent.api.app.bsky.feed.getPosts(
      { uris: [res.uri] },
      {
        headers: await network.serviceHeaders(
          sc.dids.bob,
          ids.AppBskyFeedGetPosts,
        ),
      },
    )
    expect(view.data.posts.length).toBe(1)
    expect(forSnapshot(view.data.posts[0])).toMatchSnapshot()
  })

  describe('getFeedGenerator', () => {
    it('describes a feed gen & returns online status', async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const resEven = await agent.api.app.bsky.feed.getFeedGenerator(
        { feed: feedUriAll },
        {
          headers: await network.serviceHeaders(
            sc.dids.bob,
            ids.AppBskyFeedGetFeedGenerator,
          ),
        },
      )
      expect(forSnapshot(resEven.data)).toMatchSnapshot()
      expect(resEven.data.isOnline).toBe(true)
      expect(resEven.data.isValid).toBe(true)
    })

    it('describes a feed gen & returns content mode', async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const resEven = await agent.api.app.bsky.feed.getFeedGenerator(
        { feed: feedUriContentModeVideo },
        {
          headers: await network.serviceHeaders(
            sc.dids.bob,
            ids.AppBskyFeedGetFeedGenerator,
          ),
        },
      )
      expect(forSnapshot(resEven.data)).toMatchSnapshot()
      expect(resEven.data.view.contentMode).toBe(
        'app.bsky.feed.defs#contentModeVideo',
      )
    })

    it('describes a feed gen & returns acceptsInteractions when true', async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const resAcceptsInteractions =
        await agent.api.app.bsky.feed.getFeedGenerator(
          { feed: feedUriAcceptsInteractions },
          {
            headers: await network.serviceHeaders(
              sc.dids.bob,
              ids.AppBskyFeedGetFeedGenerator,
            ),
          },
        )
      expect(forSnapshot(resAcceptsInteractions.data)).toMatchSnapshot()
      expect(resAcceptsInteractions.data.view.acceptsInteractions).toBe(true)
    })

    it('does not describe taken-down feed', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const tryGetFeed = agent.api.app.bsky.feed.getFeedGenerator(
        { feed: feedUriPrime },
        {
          headers: await network.serviceHeaders(
            sc.dids.bob,
            ids.AppBskyFeedGetFeedGenerator,
          ),
        },
      )
      await expect(tryGetFeed).rejects.toThrow('could not find feed')
    })

    // @TODO temporarily skipping while external feedgens catch-up on describeFeedGenerator
    it.skip('handles an unsupported algo', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const resOdd = await agent.api.app.bsky.feed.getFeedGenerator(
        { feed: feedUriOdd },
        {
          headers: await network.serviceHeaders(
            sc.dids.bob,
            ids.AppBskyFeedGetFeedGenerator,
          ),
        },
      )
      expect(resOdd.data.isOnline).toBe(true)
      expect(resOdd.data.isValid).toBe(false)
    })

    // @TODO temporarily skipping while external feedgens catch-up on describeFeedGenerator
    it.skip('handles an offline feed', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const pdsAgent = network.pds.getAgent()
      // make an invalid feed gen in bob's repo
      const allUriBob = AtUri.make(
        sc.dids.bob,
        'app.bsky.feed.generator',
        'all',
      )
      const bobFg = await network.createFeedGen({
        [allUriBob.toString()]: feedGenHandler(sc, 'all'),
      })

      await pdsAgent.api.app.bsky.feed.generator.create(
        { repo: sc.dids.bob, rkey: 'all' },
        {
          did: bobFg.did,
          displayName: 'All by bob',
          description: 'Provides all feed candidates - by bob',
          createdAt: new Date().toISOString(),
        },
        sc.getHeaders(sc.dids.bob),
      )
      await network.processAll()

      // now take it offline
      await bobFg.close()

      const res = await agent.api.app.bsky.feed.getFeedGenerator(
        {
          feed: allUriBob.toString(),
        },
        {
          headers: await network.serviceHeaders(
            sc.dids.alice,
            ids.AppBskyFeedGetFeedGenerator,
          ),
        },
      )
      expect(res.data.isOnline).toBe(false)
      expect(res.data.isValid).toBe(false)
    })
  })

  describe('getFeedGenerators', () => {
    it('describes multiple feed gens', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const resEven = await agent.api.app.bsky.feed.getFeedGenerators(
        { feeds: [feedUriEven, feedUriAll, feedUriPrime] },
        {
          headers: await network.serviceHeaders(
            sc.dids.bob,
            ids.AppBskyFeedGetFeedGenerators,
          ),
        },
      )
      expect(forSnapshot(resEven.data)).toMatchSnapshot()
      expect(resEven.data.feeds.map((fg) => fg.uri)).not.toContain(feedUriPrime) // taken-down
    })
  })

  describe('getSuggestedFeeds', () => {
    it('returns list of suggested feed generators', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const resEven = await agent.api.app.bsky.feed.getSuggestedFeeds(
        {},
        {
          headers: await network.serviceHeaders(
            sc.dids.bob,
            ids.AppBskyFeedGetSuggestedFeeds,
          ),
        },
      )
      expect(forSnapshot(resEven.data)).toMatchSnapshot()
      expect(resEven.data.feeds.map((fg) => fg.uri)).not.toContain(feedUriPrime) // taken-down
    })

    it('serves a page short of the limit after filtering, and returns a cursor only when more feeds are available', async ({
      network,
    }) => {
      const agent = network.bsky.getAgent()
      const exact = await network.bsky.ctx.dataplane.getSuggestedFeeds({
        limit: 4,
      })
      expect(exact.uris).toHaveLength(4)
      expect(exact.cursor).toBe('')

      const over = await network.bsky.ctx.dataplane.getSuggestedFeeds({
        limit: 3,
      })
      expect(over.uris).toHaveLength(3)
      expect(over.cursor).not.toBe('')

      // Moving the taken-down feed to the head of the results leaves 2 of the
      // 3 requested, already half of the limit, so the page is served short.
      await network.bsky.db.db
        .updateTable('suggested_feed')
        .set({ order: 0 })
        .where('uri', '=', feedUriPrime)
        .execute()
      const short = await agent.app.bsky.feed.getSuggestedFeeds({ limit: 3 })
      expect(short.data.feeds).toHaveLength(2)
      expect(short.data.cursor).toBeDefined()

      const terminal = await agent.app.bsky.feed.getSuggestedFeeds({
        limit: 3,
        cursor: short.data.cursor,
      })
      expect(terminal.data.feeds).toHaveLength(1)
      expect(terminal.data.cursor).toBeUndefined()
      await network.bsky.db.db
        .updateTable('suggested_feed')
        .set({ order: 4 })
        .where('uri', '=', feedUriPrime)
        .execute()

      const trimmed = await agent.app.bsky.feed.getSuggestedFeeds({ limit: 2 })
      expect(trimmed.data.feeds).toHaveLength(2)
      expect(trimmed.data.cursor).toBeDefined()
    })
  })

  describe('getPopularFeedGenerators', () => {
    it('gets popular feed generators', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const res = await agent.api.app.bsky.unspecced.getPopularFeedGenerators(
        {},
        {
          headers: await network.serviceHeaders(
            sc.dids.bob,
            ids.AppBskyUnspeccedGetPopularFeedGenerators,
          ),
        },
      )
      expect(res.data.feeds.map((f) => f.uri)).not.toContain(feedUriPrime) // taken-down
      expect(res.data.feeds.map((f) => f.uri)).toEqual([
        feedUriAll,
        feedUriEven,
        feedUriBadPaginationLimit,
      ])
    })

    it('searches feed generators', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const res = await agent.api.app.bsky.unspecced.getPopularFeedGenerators(
        { query: 'all' },
        {
          headers: await network.serviceHeaders(
            sc.dids.bob,
            ids.AppBskyUnspeccedGetPopularFeedGenerators,
          ),
        },
      )
      expect(res.data.feeds.map((f) => f.uri)).toEqual([feedUriAll])
    })

    it('paginates v2 feed-generator search', async ({ network }) => {
      const agent = network.bsky.getAgent()
      const dataplaneFirst =
        await network.bsky.ctx.dataplane.searchFeedGeneratorsV2({
          params: { query: '', limit: 1 },
        })
      const dataplaneSecond =
        await network.bsky.ctx.dataplane.searchFeedGeneratorsV2({
          params: {
            query: '',
            cursor: dataplaneFirst.pageInfo?.cursor,
            limit: 1,
          },
        })

      expect(dataplaneFirst.pageInfo?.cursor).not.toBe('')
      expect(dataplaneSecond.feedGenerators[0].uri).not.toBe(
        dataplaneFirst.feedGenerators[0].uri,
      )

      const override = { 'x-bsky-search-v2-override': 'test' }
      const first = await agent.app.bsky.unspecced.getPopularFeedGenerators(
        { query: 'Bad Pagination', limit: 1 },
        { headers: override },
      )
      const second = await agent.app.bsky.unspecced.getPopularFeedGenerators(
        { query: 'Bad Pagination', cursor: first.data.cursor, limit: 1 },
        { headers: override },
      )

      expect(first.data.cursor).toBeDefined()
      expect(second.data.feeds).toHaveLength(1)
      expect(second.data.feeds[0].uri).not.toBe(first.data.feeds[0].uri)
    })

    it('paginates', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const resFull =
        await agent.api.app.bsky.unspecced.getPopularFeedGenerators(
          {},
          {
            headers: await network.serviceHeaders(
              sc.dids.bob,
              ids.AppBskyUnspeccedGetPopularFeedGenerators,
            ),
          },
        )
      const resOne =
        await agent.api.app.bsky.unspecced.getPopularFeedGenerators(
          { limit: 2 },
          {
            headers: await network.serviceHeaders(
              sc.dids.bob,
              ids.AppBskyUnspeccedGetPopularFeedGenerators,
            ),
          },
        )
      const resTwo =
        await agent.api.app.bsky.unspecced.getPopularFeedGenerators(
          { cursor: resOne.data.cursor },
          {
            headers: await network.serviceHeaders(
              sc.dids.bob,
              ids.AppBskyUnspeccedGetPopularFeedGenerators,
            ),
          },
        )
      expect([...resOne.data.feeds, ...resTwo.data.feeds]).toEqual(
        resFull.data.feeds,
      )
    })

    it('uses bounded feed generator pages and serves filtered suggestions short of the limit', async ({
      network,
    }) => {
      const agent = network.bsky.getAgent()
      // Moving the taken-down feed to the head of the results leaves 2 of the
      // 3 requested, already half of the limit, so the page is served short.
      await network.bsky.db.db
        .updateTable('suggested_feed')
        .set({ order: 0 })
        .where('uri', '=', feedUriPrime)
        .execute()
      const short = await agent.app.bsky.unspecced.getPopularFeedGenerators({
        limit: 3,
      })
      expect(short.data.feeds).toHaveLength(2)
      expect(short.data.cursor).toBeDefined()

      const terminal = await agent.app.bsky.unspecced.getPopularFeedGenerators({
        limit: 3,
        cursor: short.data.cursor,
      })
      expect(terminal.data.feeds).toHaveLength(1)
      expect(terminal.data.cursor).toBeUndefined()
      await network.bsky.db.db
        .updateTable('suggested_feed')
        .set({ order: 4 })
        .where('uri', '=', feedUriPrime)
        .execute()

      const over = await agent.app.bsky.unspecced.getPopularFeedGenerators({
        limit: 2,
      })
      expect(over.data.feeds).toHaveLength(2)
      expect(over.data.cursor).toBeDefined()
    })
  })

  describe('getFeed', () => {
    it('resolves basic feed contents.', async ({ network, sc, gen }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const feed = await agent.api.app.bsky.feed.getFeed(
        { feed: feedUriEven },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetFeedSkeleton,
            gen.did,
          ),
        },
      )
      expect(feed.data.feed.map((item) => item.post.uri)).toEqual([
        sc.posts[sc.dids.alice][0].ref.uriStr,
        sc.posts[sc.dids.carol][0].ref.uriStr,
        sc.replies[sc.dids.carol][0].ref.uriStr,
      ])
      const carolPost = feed.data.feed.find(
        (item) => item.post.uri === sc.posts[sc.dids.carol][0].ref.uriStr,
      )
      expect(
        carolPost?.post.viewer?.knownLikers?.actors.map((actor) => actor.did),
      ).toEqual([sc.dids.bob])
      expect(carolPost?.post.viewer?.knownLikers?.count).toBe(1)
      expect(forSnapshot(feed.data.feed)).toMatchSnapshot()
    })

    it('resolves basic feed contents without auth.', async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const feed = await agent.api.app.bsky.feed.getFeed({ feed: feedUriEven })
      expect(feed.data.feed.map((item) => item.post.uri)).toEqual([
        sc.posts[sc.dids.alice][0].ref.uriStr,
        sc.posts[sc.dids.carol][0].ref.uriStr,
        sc.replies[sc.dids.carol][0].ref.uriStr,
      ])
      expect(forSnapshot(feed.data.feed)).toMatchSnapshot()
    })

    it('paginates, handling replies and reposts.', async ({
      network,
      sc,
      gen,
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const results = (results: AppBskyFeedGetFeed.OutputSchema[]) =>
        results.flatMap((res) => res.feed)
      const paginator = async (cursor?: string) => {
        const res = await agent.api.app.bsky.feed.getFeed(
          { feed: feedUriAll, cursor, limit: 2 },
          {
            headers: await network.serviceHeaders(
              alice,
              ids.AppBskyFeedGetFeedSkeleton,
              gen.did,
            ),
          },
        )
        return res.data
      }

      const paginatedAll: AppBskyFeedDefs.FeedViewPost[] = results(
        await paginateAll(paginator),
      )

      // Unknown post uri is omitted
      expect(paginatedAll.map((item) => item.post.uri)).toEqual([
        sc.posts[sc.dids.alice][0].ref.uriStr,
        sc.posts[sc.dids.bob][0].ref.uriStr,
        sc.posts[sc.dids.carol][0].ref.uriStr,
        sc.replies[sc.dids.carol][0].ref.uriStr,
        sc.posts[sc.dids.dan][1].ref.uriStr,
      ])
      expect(forSnapshot(paginatedAll)).toMatchSnapshot()
    })

    it('does not refill an empty filtered skeleton segment', async ({
      network,
      sc,
      gen,
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const res = await agent.api.app.bsky.feed.getFeed(
        { feed: feedUriAll, cursor: '2', limit: 2 },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetFeedSkeleton,
            gen.did,
          ),
        },
      )

      expect(res.data.feed.map((item) => item.post.uri)).toEqual([
        sc.posts[sc.dids.carol][0].ref.uriStr,
      ])
      expect(res.data.cursor).toBe('4')
    })

    it('paginates, handling feed not respecting limit.', async ({
      network,
      sc,
      gen,
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const res = await agent.api.app.bsky.feed.getFeed(
        { feed: feedUriBadPaginationLimit, limit: 3 },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetFeedSkeleton,
            gen.did,
          ),
        },
      )
      // refused to respect pagination limit, so it got cut short by appview but the cursor remains.
      expect(res.data.feed.length).toBeLessThanOrEqual(3)
      expect(parseInt(res.data.cursor || '', 10)).toBeGreaterThanOrEqual(3)
      expect(res.data.feed.map((item) => item.post.uri)).toEqual([
        sc.posts[sc.dids.alice][0].ref.uriStr,
        sc.posts[sc.dids.bob][0].ref.uriStr,
        sc.posts[sc.dids.carol][0].ref.uriStr,
      ])
    })

    it('fails on unknown feed.', async ({ network, sc, gen }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const tryGetFeed = agent.api.app.bsky.feed.getFeed(
        { feed: feedUriOdd },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetFeedSkeleton,
            gen.did,
          ),
        },
      )
      await expect(tryGetFeed).rejects.toMatchObject({
        error: 'UnknownFeed',
      })
    })

    it('returns empty cursor with feeds that echo back the same cursor from the param.', async ({
      network,
      sc,
      gen,
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const res = await agent.api.app.bsky.feed.getFeed(
        { feed: feedUriBadPaginationCursor, cursor: '1', limit: 2 },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetFeedSkeleton,
            gen.did,
          ),
        },
      )

      expect(res.data.cursor).toBeUndefined()
      expect(res.data.feed).toHaveLength(2)
    })

    it('returns empty cursor when the feed generator returns an empty page', async ({
      network,
      sc,
      gen,
    }) => {
      const agent = network.bsky.getAgent()
      const pdsAgent = network.pds.getAgent()
      const { alice } = sc.dids
      const feedUriEmptyPageWithCursor = AtUri.make(
        alice,
        'app.bsky.feed.generator',
        'empty-page-with-cursor',
      ).toString()
      await pdsAgent.api.app.bsky.feed.generator.create(
        { repo: alice, rkey: 'empty-page-with-cursor' },
        {
          did: gen.did,
          displayName: 'Empty Page With Cursor',
          description: 'Returns an empty page with a cursor',
          createdAt: new Date().toISOString(),
        },
        sc.getHeaders(alice),
      )
      await network.processAll()

      const res = await agent.api.app.bsky.feed.getFeed(
        { feed: feedUriEmptyPageWithCursor, limit: 2 },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetFeedSkeleton,
            gen.did,
          ),
        },
      )

      expect(res.data.feed).toHaveLength(0)
      expect(res.data.cursor).toBeUndefined()
    })

    it('resolves contents of taken-down feed.', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const tryGetFeed = agent.api.app.bsky.feed.getFeed(
        { feed: feedUriPrime },
        {
          headers: await network.serviceHeaders(alice, ids.AppBskyFeedGetFeed),
        },
      )
      await expect(tryGetFeed).resolves.toBeDefined()
    })

    it('receives proper auth details.', async ({ network, sc, gen }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const feed = await agent.api.app.bsky.feed.getFeed(
        { feed: feedUriEven },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetFeedSkeleton,
            gen.did,
          ),
        },
      )
      expect(feed.data['$auth']?.['aud']).toEqual(gen.did)
      expect(feed.data['$auth']?.['iss']).toEqual(alice)
      expect(feed.data['$auth']?.['lxm']).toEqual(
        ids.AppBskyFeedGetFeedSkeleton,
      )
    })

    it('accepts a getFeed service JWT for AppView.', async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const feed = await agent.api.app.bsky.feed.getFeed(
        { feed: feedUriEven },
        {
          headers: await network.serviceHeaders(alice, ids.AppBskyFeedGetFeed),
        },
      )
      expect(feed.data['$auth']).toMatchObject({
        aud: network.bsky.ctx.cfg.serverDid,
        lxm: ids.AppBskyFeedGetFeed,
      })
    })

    it('rejects a getFeedSkeleton service JWT not for the feed generator.', async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const tryGetFeed = agent.api.app.bsky.feed.getFeed(
        { feed: feedUriEven },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetFeedSkeleton,
          ),
        },
      )
      await expect(tryGetFeed).rejects.toMatchObject({
        status: 401,
        error: 'BadJwtAudience',
      })
    })

    it('rejects a getFeed service JWT not for AppView.', async ({
      network,
      sc,
      gen,
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const tryGetFeed = agent.api.app.bsky.feed.getFeed(
        { feed: feedUriEven },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetFeed,
            gen.did,
          ),
        },
      )
      await expect(tryGetFeed).rejects.toMatchObject({
        status: 401,
        error: 'BadJwtAudience',
      })
    })

    it('passes through auth error from feed.', async ({ network }) => {
      const agent = network.bsky.getAgent()
      const tryGetFeed = agent.api.app.bsky.feed.getFeed({
        feed: feedUriNeedsAuth,
      })
      const err = await tryGetFeed.catch((err) => err)
      assert(err instanceof XRPCError)
      expect(err.status).toBe(401)
      expect(err.message).toBe('This feed requires auth')
    })

    it('provides timing info in server-timing header.', async ({
      network,
      sc,
      gen,
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const result = await agent.api.app.bsky.feed.getFeed(
        { feed: feedUriEven },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetFeedSkeleton,
            gen.did,
          ),
        },
      )
      expect(result.headers['server-timing']).toMatch(
        /^skele;dur=\d+, hydr;dur=\d+$/,
      )
    })

    it('propagates skeletonReasonPin as ReasonPin.', async ({
      network,
      sc,
      gen,
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const feed = await agent.api.app.bsky.feed.getFeed(
        { feed: feedUriPinned },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetFeedSkeleton,
            gen.did,
          ),
        },
      )
      expect(feed.data.feed).toHaveLength(1)
      expect(AppBskyFeedDefs.isReasonPin(feed.data.feed[0].reason)).toBe(true)
    })

    describe('BSG token', () => {
      const serviceJwt = async (
        network: TestNetwork,
        alice: DidString,
        gen: TestFeedGen,
      ) => {
        const { authorization } = await network.serviceHeaders(
          alice,
          ids.AppBskyFeedGetFeedSkeleton,
          gen.did,
        )
        return authorization.slice('Bearer '.length)
      }

      const bsgHeaders = async (
        alice: DidString,
        claims: Record<string, unknown>,
      ) => {
        const token = await new jose.SignJWT({
          iss: 'bsg',
          aud: 'bsky',
          lxm: ids.AppBskyFeedGetFeed,
          scopes: ['read', 'write:service'],
          sub: alice,
          ...claims,
        })
          .setProtectedHeader({ alg: 'HS256', typ: 'bsg+jwt' })
          .setExpirationTime('1m')
          .sign(Buffer.from(bsgJwtSecret, 'utf8'))
        return { authorization: `Bearer ${token}` }
      }

      it('forwards the service JWT wrapped in a BSG token.', async ({
        network,
        sc,
        gen,
      }) => {
        const agent = network.bsky.getAgent()
        const { alice } = sc.dids
        const feed = await agent.api.app.bsky.feed.getFeed(
          { feed: feedUriEven },
          {
            headers: await bsgHeaders(alice, {
              service_auth: await serviceJwt(network, alice, gen),
            }),
          },
        )
        expect(feed.data['$auth']).toMatchObject({
          iss: alice,
          aud: gen.did,
          lxm: ids.AppBskyFeedGetFeedSkeleton,
        })
      })

      it('rejects a wrapped service JWT not for the feed generator.', async ({
        network,
        sc,
      }) => {
        const agent = network.bsky.getAgent()
        const { alice } = sc.dids
        const { authorization } = await network.serviceHeaders(
          alice,
          ids.AppBskyFeedGetFeedSkeleton,
        )
        const tryGetFeed = agent.api.app.bsky.feed.getFeed(
          { feed: feedUriEven },
          {
            headers: await bsgHeaders(alice, {
              service_auth: authorization.slice('Bearer '.length),
            }),
          },
        )
        await expect(tryGetFeed).rejects.toMatchObject({
          status: 401,
          error: 'BadJwtAudience',
        })
      })

      it('rejects a BSG token with a user but without a service JWT.', async ({
        network,
        sc,
      }) => {
        const agent = network.bsky.getAgent()
        const { alice } = sc.dids
        const tryGetFeed = agent.api.app.bsky.feed.getFeed(
          { feed: feedUriEven },
          { headers: await bsgHeaders(alice, {}) },
        )
        await expect(tryGetFeed).rejects.toMatchObject({
          status: 401,
          error: 'InvalidToken',
        })
      })
    })

    it('returns an upstream failure error when the feed is down.', async ({
      network,
      sc,
      gen,
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      await gen.close() // @NOTE must be last test
      const tryGetFeed = agent.api.app.bsky.feed.getFeed(
        { feed: feedUriEven },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetFeedSkeleton,
            gen.did,
          ),
        },
      )
      await expect(tryGetFeed).rejects.toThrow('feed unavailable')
    })
  })
})

const feedGenHandler =
  (
    sc: SeedClient<TestNetwork>,
    feedName:
      | 'even'
      | 'all'
      | 'prime'
      | 'bad-pagination-limit'
      | 'bad-pagination-cursor'
      | 'empty-page-with-cursor'
      | 'needs-auth'
      | 'accepts-interactions'
      | 'pinned',
  ): SkeletonHandler =>
  async ({ req, params }) => {
    if (feedName === 'pinned') {
      return {
        encoding: 'application/json',
        body: {
          feed: [
            {
              post: sc.posts[sc.dids.alice][0].ref.uriStr,
              reason: {
                $type: 'app.bsky.feed.defs#skeletonReasonPin',
              },
            },
          ],
        } satisfies app.bsky.feed.getFeedSkeleton.$OutputBody,
      }
    }
    if (feedName === 'empty-page-with-cursor') {
      return {
        encoding: 'application/json',
        body: {
          feed: [],
          cursor: 'next',
        } satisfies app.bsky.feed.getFeedSkeleton.$OutputBody,
      }
    }
    if (feedName === 'needs-auth' && !req.headers.authorization) {
      throw new AuthRequiredError('This feed requires auth')
    }
    const { limit, cursor } = params
    const candidates: app.bsky.feed.defs.SkeletonFeedPost[] = [
      { post: sc.posts[sc.dids.alice][0].ref.uriStr },
      { post: sc.posts[sc.dids.bob][0].ref.uriStr },
      { post: sc.posts[sc.dids.carol][0].ref.uriStr },
      { post: `at://did:plc:unknown/app.bsky.feed.post/${TID.nextStr()}` }, // Doesn't exist
      { post: sc.replies[sc.dids.carol][0].ref.uriStr }, // Reply
      // Repost (accurate)
      {
        post: sc.posts[sc.dids.dan][1].ref.uriStr,
        reason: {
          $type: 'app.bsky.feed.defs#skeletonReasonRepost',
          repost: sc.reposts[sc.dids.carol][0].uriStr,
        },
      },
      // Repost (inaccurate)
      {
        post: sc.posts[sc.dids.alice][1].ref.uriStr,
        reason: {
          $type: 'app.bsky.feed.defs#skeletonReasonRepost',
          repost: sc.reposts[sc.dids.carol][0].uriStr,
        },
      },
    ]

    const candidatesWithContext = candidates.map(<I>(item: I, i: number) => ({
      ...item,
      feedContext: `item-${i}` as const,
    })) // add a deterministic context to test passthrough

    const offset = cursor ? parseInt(cursor, 10) : 0
    const fullFeed = candidatesWithContext.filter((_, i) => {
      if (feedName === 'even') {
        return i % 2 === 0
      }
      if (feedName === 'prime') {
        return [2, 3, 5, 7, 11, 13].includes(i)
      }
      return true
    })
    const feedResults =
      feedName === 'bad-pagination-limit'
        ? fullFeed.slice(offset) // does not respect limit
        : fullFeed.slice(offset, offset + limit)
    const lastResult = feedResults.at(-1)
    const cursorResult =
      feedName === 'bad-pagination-cursor'
        ? cursor
        : lastResult
          ? (fullFeed.indexOf(lastResult) + 1).toString()
          : undefined

    return {
      encoding: 'application/json',
      body: {
        feed: feedResults,
        cursor: cursorResult,
        reqId: 'req-id-abc-def-ghi',
        // @ts-expect-error for testing purposes
        $auth: jwtBody(req.headers.authorization),
      } satisfies app.bsky.feed.getFeedSkeleton.$OutputBody,
    }
  }

const jwtBody = (authHeader?: string): Record<string, unknown> | undefined => {
  if (!authHeader?.startsWith('Bearer')) return undefined
  const jwt = authHeader.replace('Bearer ', '')
  const [, bodyb64] = jwt.split('.')
  const body = JSON.parse(Buffer.from(bodyb64, 'base64').toString())
  if (!body || typeof body !== 'object') return undefined
  return body
}
