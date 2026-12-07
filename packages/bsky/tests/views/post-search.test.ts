import { describe, expect } from 'vitest'
import { type AppBskyFeedSearchPosts, ids } from '@atproto/api'
import { type SeedClient, type TestNetwork, usersSeed } from '@atproto/dev-env'
import type { DidString } from '@atproto/syntax'
import type { DatabaseSchema } from '../../src/index.js'
import { networkTestWithSeed } from '../_fixtures.js'

const TAG_HIDE = 'hide'
const TAG_ALWAYS_HIDE = 'always-hide'

const it = networkTestWithSeed(async (sc) => {
  const { network } = sc
  await usersSeed(sc)

  const alice = sc.dids.alice
  const bob = sc.dids.bob

  await sc.post(alice, 'good doggo')
  const post1 = await sc.post(alice, 'bad doggo')
  await sc.post(alice, 'cute doggo')
  await network.processAll()

  await sc.post(alice, 'a unicorn')
  const unicornPostAlwaysHidden = await sc.post(alice, 'another unicorn')
  // Post by an author whose profile carries an always-hide tag. The post
  // itself is untagged.
  await sc.post(bob, 'a narwhal')
  await network.processAll()

  await createTag(network.bsky.db.db, {
    uri: post1.ref.uriStr,
    val: TAG_HIDE,
  })
  await createTag(network.bsky.db.db, {
    uri: unicornPostAlwaysHidden.ref.uriStr,
    val: TAG_ALWAYS_HIDE,
  })
  // Tag bob's profile record so the always-hide tag applies via the author.
  await createTag(network.bsky.db.db, {
    uri: `at://${bob}/app.bsky.actor.profile/self`,
    val: TAG_ALWAYS_HIDE,
  })
})
  .extend(
    'networkOptions',
    { scope: 'file' },
    {
      bsky: {
        searchTagsHide: new Set([TAG_HIDE]),
        searchTagsHideAll: new Set([TAG_ALWAYS_HIDE]),
        searchV2OverrideHeader: 'test',
      },
    },
  )
  // The posts the seed created, in this order.
  .extend('posts', { scope: 'file' }, ({ sc }) => {
    const [post0, post1, post2, unicornPost, unicornPostAlwaysHidden] =
      sc.posts[sc.dids.alice]
    const [narwhalPostByTaggedAuthor] = sc.posts[sc.dids.bob]
    return {
      post0,
      post1,
      post2,
      // 'unicorn' term, kept separate from the 'doggo' posts above so the
      // always-hide cases don't perturb the existing expectations.
      unicornPost,
      unicornPostAlwaysHidden,
      // 'narwhal' term: post is untagged but its author's profile carries an
      // always-hide moderation tag, so it should be filtered on author grounds.
      narwhalPostByTaggedAuthor,
      allResults: [post2.ref.uriStr, post1.ref.uriStr, post0.ref.uriStr],
      nonTaggedResults: [post2.ref.uriStr, post0.ref.uriStr],
    }
  })

describe('appview search', () => {
  it.beforeEach(({ network }) => network.processAll())

  describe('pagination', () => {
    it('searchPosts serves a page short of the limit after filtering, and returns a cursor only when more posts are available', async ({
      network,
      sc,
      posts: { nonTaggedResults },
    }) => {
      const agent = network.bsky.getAgent()
      const { alice, carol } = sc.dids
      const exact = await network.bsky.ctx.dataplane.searchPosts({
        term: 'doggo',
        limit: 3,
      })
      expect(exact.uris).toHaveLength(3)
      expect(exact.cursor).toBe('')

      const over = await network.bsky.ctx.dataplane.searchPosts({
        term: 'doggo',
        limit: 2,
      })
      expect(over.uris).toHaveLength(2)
      expect(over.cursor).not.toBe('')

      // The tagged post sits between the two visible ones, so the first page
      // holds one of the two requested. That is already half of the limit.
      const short = await agent.app.bsky.feed.searchPosts(
        { q: 'doggo', sort: 'top', limit: 2 },
        {
          headers: await network.serviceHeaders(
            carol,
            ids.AppBskyFeedSearchPosts,
          ),
        },
      )
      expect(short.data.posts.map((post) => post.uri)).toEqual([
        nonTaggedResults[0],
      ])
      expect(short.data.cursor).toBeDefined()

      const terminal = await agent.app.bsky.feed.searchPosts(
        { q: 'doggo', sort: 'top', limit: 2, cursor: short.data.cursor },
        {
          headers: await network.serviceHeaders(
            carol,
            ids.AppBskyFeedSearchPosts,
          ),
        },
      )
      expect(terminal.data.posts.map((post) => post.uri)).toEqual([
        nonTaggedResults[1],
      ])
      expect(terminal.data.cursor).toBeUndefined()

      const trimmed = await agent.app.bsky.feed.searchPosts(
        { q: 'doggo', sort: 'top', limit: 2 },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedSearchPosts,
          ),
        },
      )
      expect(trimmed.data.posts).toHaveLength(2)
      expect(trimmed.data.cursor).toBeDefined()
    })

    it('searchPostsV2 bounds pages and limits unauthenticated search to one request', async ({
      network,
      sc,
      posts: { nonTaggedResults },
    }) => {
      const agent = network.bsky.getAgent()
      const { alice, carol } = sc.dids
      const exact = await network.bsky.ctx.dataplane.searchPostsV2({
        params: { query: 'doggo', limit: 3 },
      })
      expect(exact.posts).toHaveLength(3)
      expect(exact.pageInfo?.cursor).toBe('')

      const over = await network.bsky.ctx.dataplane.searchPostsV2({
        params: { query: 'doggo', limit: 2 },
      })
      expect(over.posts).toHaveLength(2)
      expect(over.pageInfo?.cursor).not.toBe('')

      const override = { 'x-bsky-search-v2-override': 'test' }
      const unauthenticated = await agent.app.bsky.feed.searchPostsV2(
        { query: 'doggo', sort: 'top', limit: 2 },
        { headers: override },
      )
      expect(unauthenticated.data.posts).toHaveLength(1)
      expect(unauthenticated.data.cursor).toBeDefined()

      await expect(
        agent.app.bsky.feed.searchPostsV2(
          {
            query: 'doggo',
            sort: 'top',
            limit: 2,
            cursor: unauthenticated.data.cursor,
          },
          { headers: override },
        ),
      ).rejects.toThrow('Request forbidden by administrative rules.')

      // The tagged post sits between the two visible ones, so the first page
      // holds one of the two requested. That is already half of the limit.
      const short = await agent.app.bsky.feed.searchPostsV2(
        { query: 'doggo', sort: 'top', limit: 2 },
        {
          headers: {
            ...(await network.serviceHeaders(
              carol,
              ids.AppBskyFeedSearchPostsV2,
            )),
            ...override,
          },
        },
      )
      expect(short.data.posts.map((post) => post.uri)).toEqual([
        nonTaggedResults[0],
      ])
      expect(short.data.cursor).toBeDefined()

      const terminal = await agent.app.bsky.feed.searchPostsV2(
        {
          query: 'doggo',
          sort: 'top',
          limit: 2,
          cursor: short.data.cursor,
        },
        {
          headers: {
            ...(await network.serviceHeaders(
              carol,
              ids.AppBskyFeedSearchPostsV2,
            )),
            ...override,
          },
        },
      )
      expect(terminal.data.posts.map((post) => post.uri)).toEqual([
        nonTaggedResults[1],
      ])
      expect(terminal.data.cursor).toBeUndefined()

      const trimmed = await agent.app.bsky.feed.searchPostsV2(
        { query: 'doggo', sort: 'top', limit: 2 },
        {
          headers: {
            ...(await network.serviceHeaders(
              alice,
              ids.AppBskyFeedSearchPostsV2,
            )),
            ...override,
          },
        },
      )
      expect(trimmed.data.posts).toHaveLength(2)
      expect(trimmed.data.cursor).toBeDefined()
    })
  })

  describe(`post search with 'top' sort`, () => {
    type Context = {
      sc: SeedClient<TestNetwork>
      alice: DidString
      bob: DidString
      carol: DidString
      allResults: string[]
      nonTaggedResults: string[]
    }

    type TestCase = {
      name: string
      viewer: (ctx: Context) => string
      queryParams: (ctx: Context) => AppBskyFeedSearchPosts.QueryParams
      expectedPostUris: (ctx: Context) => string[]
    }

    const tests: TestCase[] = [
      // 'top' cases
      {
        name: `with 'top' sort, finds only non-tagged posts`,
        viewer: ({ carol }) => carol,
        queryParams: () => ({ q: 'doggo', sort: 'top' }),
        expectedPostUris: ({ nonTaggedResults }) => nonTaggedResults,
      },
      {
        name: `with 'top' sort, includes tagged posts from the viewer`,
        viewer: ({ alice }) => alice,
        queryParams: () => ({ q: 'doggo', sort: 'top' }),
        expectedPostUris: ({ allResults }) => allResults,
      },
      {
        name: `with 'top' sort, finds only non-tagged posts, even specifying author`,
        viewer: ({ carol }) => carol,
        queryParams: ({ alice }) => ({
          q: `doggo`,
          author: alice,
          sort: 'top',
        }),
        expectedPostUris: ({ nonTaggedResults }) => nonTaggedResults,
      },
      {
        name: `with 'top' sort, finds only non-tagged posts, even specifying from:`,
        viewer: ({ carol }) => carol,
        queryParams: ({ sc, alice }) => ({
          q: `doggo from:${sc.accounts[alice].handle}`,
          sort: 'top',
        }),
        expectedPostUris: ({ nonTaggedResults }) => nonTaggedResults,
      },
      {
        name: `with 'top' sort, finds only non-tagged posts, even specifying DID`,
        viewer: ({ carol }) => carol,
        queryParams: ({ alice }) => ({ q: `doggo ${alice}`, sort: 'top' }),
        expectedPostUris: ({ nonTaggedResults }) => nonTaggedResults,
      },
      {
        name: `with 'top' sort, finds no posts if specifying user who didn't post the term`,
        viewer: ({ carol }) => carol,
        queryParams: ({ bob }) => ({ q: `doggo ${bob}`, sort: 'top' }),
        expectedPostUris: () => [],
      },

      // 'latest' cases
      {
        name: `with 'latest' sort, finds only non-tagged posts`,
        viewer: ({ carol }) => carol,
        queryParams: () => ({ q: 'doggo', sort: 'latest' }),
        expectedPostUris: ({ nonTaggedResults }) => nonTaggedResults,
      },
      {
        name: `with 'latest' sort, includes tagged posts from the viewer`,
        viewer: ({ alice }) => alice,
        queryParams: () => ({ q: 'doggo', sort: 'latest' }),
        expectedPostUris: ({ allResults }) => allResults,
      },
      {
        name: `with 'latest' sort, finds all posts if specifying author`,
        viewer: ({ carol }) => carol,
        queryParams: ({ alice }) => ({
          q: `doggo`,
          author: alice,
          sort: 'latest',
        }),
        expectedPostUris: ({ allResults }) => allResults,
      },
      {
        name: `with 'latest' sort, finds all posts if specifying from:`,
        viewer: ({ carol }) => carol,
        queryParams: ({ sc, alice }) => ({
          q: `doggo from:${sc.accounts[alice].handle}`,
          sort: 'latest',
        }),
        expectedPostUris: ({ allResults }) => allResults,
      },
      {
        name: `with 'latest' sort, finds all posts if specifying DID`,
        viewer: ({ carol }) => carol,
        queryParams: ({ alice }) => ({ q: `doggo ${alice}`, sort: 'latest' }),
        expectedPostUris: ({ allResults }) => allResults,
      },
      {
        name: `with 'latest' sort, finds no posts if specifying user who didn't post the term`,
        viewer: ({ carol }) => carol,
        queryParams: ({ bob }) => ({ q: `doggo ${bob}`, sort: 'latest' }),
        expectedPostUris: () => [],
      },
    ]

    it.for(tests)(
      '$name',
      async (
        { viewer, queryParams, expectedPostUris },
        { network, sc, posts: { allResults, nonTaggedResults } },
      ) => {
        const agent = network.bsky.getAgent()
        const { alice, bob, carol } = sc.dids
        const ctx = { sc, alice, bob, carol, allResults, nonTaggedResults }
        const res = await agent.app.bsky.feed.searchPosts(queryParams(ctx), {
          headers: await network.serviceHeaders(
            viewer(ctx),
            ids.AppBskyFeedSearchPosts,
          ),
        })
        expect(res.data.posts.map((p) => p.uri)).toStrictEqual(
          expectedPostUris(ctx),
        )
      },
    )

    it('mod service finds even tagged posts', async ({
      network,
      posts: { allResults },
    }) => {
      const ozoneAgent = network.ozone.getAgent()
      const resTop = await ozoneAgent.app.bsky.feed.searchPosts(
        { q: 'doggo', sort: 'top' },
        { headers: await network.ozone.modHeaders(ids.AppBskyFeedSearchPosts) },
      )
      const resLatest = await ozoneAgent.app.bsky.feed.searchPosts(
        { q: 'doggo', sort: 'latest' },
        { headers: await network.ozone.modHeaders(ids.AppBskyFeedSearchPosts) },
      )

      expect(resTop.data.posts.map((p) => p.uri)).toStrictEqual(allResults)
      expect(resLatest.data.posts.map((p) => p.uri)).toStrictEqual(allResults)
    })
  })

  describe('searchTagsHideAll', () => {
    // Unlike searchTagsHide, an always-hide tag is filtered from every
    // surface: both 'top' and 'latest', and even when an author is specified.
    it.for(['top', 'latest'] as const)(
      `with '%s' sort, hides always-hidden posts`,
      async (sort, { network, sc, posts: { unicornPost } }) => {
        const agent = network.bsky.getAgent()
        const { carol } = sc.dids
        const res = await agent.app.bsky.feed.searchPosts(
          { q: 'unicorn', sort },
          {
            headers: await network.serviceHeaders(
              carol,
              ids.AppBskyFeedSearchPosts,
            ),
          },
        )
        expect(res.data.posts.map((p) => p.uri)).toStrictEqual([
          unicornPost.ref.uriStr,
        ])
      },
    )

    it.for(['top', 'latest'] as const)(
      `with '%s' sort, hides always-hidden posts even when specifying author`,
      async (sort, { network, sc, posts: { unicornPost } }) => {
        const agent = network.bsky.getAgent()
        const { alice, carol } = sc.dids
        const res = await agent.app.bsky.feed.searchPosts(
          { q: 'unicorn', author: alice, sort },
          {
            headers: await network.serviceHeaders(
              carol,
              ids.AppBskyFeedSearchPosts,
            ),
          },
        )
        expect(res.data.posts.map((p) => p.uri)).toStrictEqual([
          unicornPost.ref.uriStr,
        ])
      },
    )

    it('includes always-hidden posts from the viewer', async ({
      network,
      sc,
      posts: { unicornPost, unicornPostAlwaysHidden },
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const res = await agent.app.bsky.feed.searchPosts(
        { q: 'unicorn', sort: 'latest' },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedSearchPosts,
          ),
        },
      )
      expect(res.data.posts.map((p) => p.uri)).toStrictEqual([
        unicornPostAlwaysHidden.ref.uriStr,
        unicornPost.ref.uriStr,
      ])
    })

    it('mod service finds even always-hidden posts', async ({
      network,
      posts: { unicornPost, unicornPostAlwaysHidden },
    }) => {
      const ozoneAgent = network.ozone.getAgent()
      const res = await ozoneAgent.app.bsky.feed.searchPosts(
        { q: 'unicorn', sort: 'latest' },
        { headers: await network.ozone.modHeaders(ids.AppBskyFeedSearchPosts) },
      )
      expect(res.data.posts.map((p) => p.uri)).toStrictEqual([
        unicornPostAlwaysHidden.ref.uriStr,
        unicornPost.ref.uriStr,
      ])
    })
  })

  describe('hiding by author moderation tags', () => {
    // The post is untagged, but its author's profile carries an always-hide
    // tag, so it is filtered as if the post itself were tagged.
    it.for(['top', 'latest'] as const)(
      `with '%s' sort, hides posts by an always-hidden author`,
      async (sort, { network, sc }) => {
        const agent = network.bsky.getAgent()
        const { carol } = sc.dids
        const res = await agent.app.bsky.feed.searchPosts(
          { q: 'narwhal', sort },
          {
            headers: await network.serviceHeaders(
              carol,
              ids.AppBskyFeedSearchPosts,
            ),
          },
        )
        expect(res.data.posts.map((p) => p.uri)).toStrictEqual([])
      },
    )

    it.for(['top', 'latest'] as const)(
      `with '%s' sort, hides posts by an always-hidden author even when specifying that author`,
      async (sort, { network, sc }) => {
        const agent = network.bsky.getAgent()
        const { bob, carol } = sc.dids
        const res = await agent.app.bsky.feed.searchPosts(
          { q: 'narwhal', author: bob, sort },
          {
            headers: await network.serviceHeaders(
              carol,
              ids.AppBskyFeedSearchPosts,
            ),
          },
        )
        expect(res.data.posts.map((p) => p.uri)).toStrictEqual([])
      },
    )

    it('includes posts by an always-hidden author when they are the viewer', async ({
      network,
      sc,
      posts: { narwhalPostByTaggedAuthor },
    }) => {
      const agent = network.bsky.getAgent()
      const { bob } = sc.dids
      const res = await agent.app.bsky.feed.searchPosts(
        { q: 'narwhal', sort: 'latest' },
        {
          headers: await network.serviceHeaders(
            bob,
            ids.AppBskyFeedSearchPosts,
          ),
        },
      )
      expect(res.data.posts.map((p) => p.uri)).toStrictEqual([
        narwhalPostByTaggedAuthor.ref.uriStr,
      ])
    })

    it('mod service finds posts by an always-hidden author', async ({
      network,
      posts: { narwhalPostByTaggedAuthor },
    }) => {
      const ozoneAgent = network.ozone.getAgent()
      const res = await ozoneAgent.app.bsky.feed.searchPosts(
        { q: 'narwhal', sort: 'latest' },
        { headers: await network.ozone.modHeaders(ids.AppBskyFeedSearchPosts) },
      )
      expect(res.data.posts.map((p) => p.uri)).toStrictEqual([
        narwhalPostByTaggedAuthor.ref.uriStr,
      ])
    })
  })
})

const createTag = async (
  db: DatabaseSchema,
  opts: {
    uri: string
    val: string
  },
) => {
  await db
    .updateTable('record')
    .set({
      tags: JSON.stringify([opts.val]),
    })
    .where('uri', '=', opts.uri)
    .returningAll()
    .execute()
}
