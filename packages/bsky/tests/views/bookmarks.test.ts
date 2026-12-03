import assert from 'node:assert'
import { describe, expect, vi } from 'vitest'
import {
  type $Typed,
  AppBskyBookmarkCreateBookmark,
  type AppBskyBookmarkDefs,
  AppBskyBookmarkDeleteBookmark,
  type AppBskyBookmarkGetBookmarks,
  AppBskyFeedDefs,
  ids,
} from '@atproto/api'
import type { RecordRef, TestNetwork } from '@atproto/dev-env'
import { basicTest } from '@atproto/dev-infra/fixtures'
import { forSnapshot, paginateAll } from '../_util.js'

type Database = TestNetwork['bsky']['db']

// Each test starts once the network processed what came before it, and leaves
// no bookmarks behind.
const it = basicTest.extend('bookmarks', async ({ network }, { onCleanup }) => {
  await network.processAll()
  onCleanup(async () => {
    vi.resetAllMocks()
    // Drain pending bsync ops before clearing, so a stale op can't land after
    // the reset.
    await network.processAll()
    await clearPrivateData(network.bsky.db)
    await clearBookmarks(network.bsky.db)
  })
  return bookmarksClient(network)
})

const bookmarksClient = (network: TestNetwork) => {
  const agent = network.bsky.getAgent()

  const get = async (actor: string, limit?: number, cursor?: string) =>
    agent.app.bsky.bookmark.getBookmarks(
      { limit, cursor },
      {
        headers: await network.serviceHeaders(
          actor,
          ids.AppBskyBookmarkGetBookmarks,
        ),
      },
    )

  const create = async (actor: string, ref: RecordRef) =>
    agent.app.bsky.bookmark.createBookmark(
      { cid: ref.cidStr, uri: ref.uriStr },
      {
        headers: await network.serviceHeaders(
          actor,
          ids.AppBskyBookmarkCreateBookmark,
        ),
      },
    )

  const del = async (actor: string, ref: RecordRef) =>
    agent.app.bsky.bookmark.deleteBookmark(
      { uri: ref.uriStr },
      {
        headers: await network.serviceHeaders(
          actor,
          ids.AppBskyBookmarkDeleteBookmark,
        ),
      },
    )

  const getPost = async (actor: string, ref: RecordRef) => {
    const { data } = await agent.app.bsky.feed.getPosts(
      { uris: [ref.uriStr] },
      {
        headers: await network.serviceHeaders(actor, ids.AppBskyFeedGetPosts),
      },
    )

    return data.posts[0]
  }

  return { get, create, del, getPost }
}

describe('appview bookmarks views', () => {
  describe('creation', () => {
    it('creates bookmarks', async ({
      network,
      sc,
      bookmarks: { get, create },
    }) => {
      const { alice, bob, carol } = sc.dids
      await create(alice, sc.posts[alice][0].ref)
      await create(alice, sc.posts[bob][0].ref)
      await create(alice, sc.posts[carol][0].ref)

      await create(bob, sc.posts[bob][0].ref)
      await create(bob, sc.posts[carol][0].ref)
      await network.processAll()

      const { data: dataAlice } = await get(alice)
      expect(dataAlice.bookmarks).toHaveLength(3)

      const { data: dataBob } = await get(bob)
      expect(dataBob.bookmarks).toHaveLength(2)
    })

    it('is idempotent', async ({ network, sc, bookmarks: { get, create } }) => {
      const { alice } = sc.dids
      const uri = sc.posts[alice][0].ref

      await create(alice, uri)
      await network.processAll()
      const { data: data0 } = await get(alice)
      expect(data0.bookmarks).toHaveLength(1)

      await create(alice, uri)
      await network.processAll()
      const { data: data1 } = await get(alice)
      expect(data1.bookmarks).toHaveLength(1)
    })

    it('fails on unsupported collections', async ({
      sc,
      bookmarks: { create },
    }) => {
      const { alice, bob } = sc.dids
      const followRef = sc.follows[alice][bob]
      await expect(create(alice, followRef)).rejects.toThrow(
        AppBskyBookmarkCreateBookmark.UnsupportedCollectionError,
      )
    })
  })

  describe('deletion', () => {
    it('removes bookmarks', async ({
      network,
      sc,
      bookmarks: { get, create, del },
    }) => {
      const { alice, bob, carol } = sc.dids
      await create(alice, sc.posts[alice][0].ref)
      await create(alice, sc.posts[bob][0].ref)
      await create(alice, sc.posts[carol][0].ref)
      await network.processAll()

      const { data: dataBefore } = await get(alice)
      expect(dataBefore.bookmarks).toHaveLength(3)

      await del(alice, sc.posts[alice][0].ref)
      await del(alice, sc.posts[carol][0].ref)
      await network.processAll()

      const { data: dataAfter } = await get(alice)
      expect(dataAfter.bookmarks).toHaveLength(1)
    })

    it('is idempotent', async ({
      network,
      sc,
      bookmarks: { get, create, del },
    }) => {
      const { alice } = sc.dids
      const uri = sc.posts[alice][0].ref
      await create(alice, uri)
      // deleteBookmark resolves the bookmark's key from indexed state, so the
      // create must be indexed before the delete is issued.
      await network.processAll()

      await del(alice, uri)
      await network.processAll()
      const { data: data0 } = await get(alice)
      expect(data0.bookmarks).toHaveLength(0)

      await del(alice, uri)
      await network.processAll()
      const { data: data1 } = await get(alice)
      expect(data1.bookmarks).toHaveLength(0)
    })

    it('fails on unsupported collections', async ({
      sc,
      bookmarks: { del },
    }) => {
      const { alice, bob } = sc.dids
      const followRef = sc.follows[alice][bob]
      await expect(del(alice, followRef)).rejects.toThrow(
        AppBskyBookmarkDeleteBookmark.UnsupportedCollectionError,
      )
    })
  })

  describe('listing', () => {
    it('gets empty bookmarks', async ({ sc, bookmarks: { get } }) => {
      const { alice } = sc.dids
      const { data } = await get(alice)
      expect(data.bookmarks).toHaveLength(0)
    })

    it('includes the bookmarked viewer state', async ({
      network,
      sc,
      bookmarks: { create, del, getPost },
    }) => {
      const { alice, bob } = sc.dids
      const ref = sc.posts[bob][0].ref

      const postBefore = await getPost(alice, ref)
      expect(postBefore.viewer?.bookmarked).toBe(false)

      await create(alice, ref)
      await network.processAll()
      const postAfterCreate = await getPost(alice, ref)
      expect(postAfterCreate.viewer?.bookmarked).toBe(true)
      const postAfterCreateForBob = await getPost(bob, ref)
      expect(postAfterCreateForBob.viewer?.bookmarked).toBe(false)

      await del(alice, ref)
      await network.processAll()
      const postAfterDel = await getPost(alice, ref)
      expect(postAfterDel.viewer?.bookmarked).toBe(false)
    })

    it('includes the bookmark counts', async ({
      network,
      sc,
      bookmarks: { create, del, getPost },
    }) => {
      const { alice, bob, carol } = sc.dids
      const uri = sc.posts[bob][0].ref

      const postBefore = await getPost(alice, uri)
      expect(postBefore.bookmarkCount).toBe(0)

      await create(alice, uri)
      await create(carol, uri)
      await network.processAll()
      const postAfterCreate = await getPost(alice, uri)
      expect(postAfterCreate.bookmarkCount).toBe(2)
      const postAfterCreateForBob = await getPost(bob, uri)
      expect(postAfterCreateForBob.bookmarkCount).toBe(2)

      await del(alice, uri)
      await network.processAll()
      const postAfterAliceDel = await getPost(alice, uri)
      expect(postAfterAliceDel.bookmarkCount).toBe(1)

      await del(carol, uri)
      await network.processAll()
      const postAfterCarolDel = await getPost(carol, uri)
      expect(postAfterCarolDel.bookmarkCount).toBe(0)
    })

    it('paginates bookmarks in descending order', async ({
      network,
      sc,
      bookmarks: { get, create },
    }) => {
      const { alice, bob, carol, dan } = sc.dids
      await create(alice, sc.posts[alice][0].ref)
      await create(alice, sc.posts[alice][1].ref)
      await create(alice, sc.posts[bob][0].ref)
      await create(alice, sc.posts[bob][1].ref)
      await create(alice, sc.posts[carol][0].ref)
      await create(alice, sc.posts[dan][0].ref)
      await create(alice, sc.posts[dan][1].ref)
      await network.processAll()

      const results = (out: AppBskyBookmarkGetBookmarks.OutputSchema[]) =>
        out.flatMap((res) => res.bookmarks)

      const paginator = async (cursor?: string) => {
        const res = await get(alice, 2, cursor)
        return res.data
      }

      const fullRes = await get(alice)
      expect(fullRes.data.bookmarks.length).toBe(7)

      const paginatedRes = await paginateAll(paginator)
      paginatedRes.forEach((res) =>
        expect(res.bookmarks.length).toBeLessThanOrEqual(2),
      )
      expect(paginatedRes[0].cursor).toBeDefined()
      expect(paginatedRes.at(-1)?.cursor).toBeUndefined()

      const full = results([fullRes.data])
      assertPostViews(full)

      const paginated = results(paginatedRes)
      assertPostViews(paginated)

      // Check items are the same.
      const sort = (
        a: { item: $Typed<AppBskyFeedDefs.PostView> },
        b: { item: $Typed<AppBskyFeedDefs.PostView> },
      ) => (a.item.uri > b.item.uri ? 1 : -1)
      expect([...paginated].sort(sort)).toEqual([...full].sort(sort))

      // Check pagination ordering.
      expect(paginated.at(0)?.subject).toStrictEqual({
        uri: sc.posts[dan][1].ref.uriStr,
        cid: sc.posts[dan][1].ref.cidStr,
      })
      expect(paginated.at(-1)?.subject).toStrictEqual({
        uri: sc.posts[alice][0].ref.uriStr,
        cid: sc.posts[alice][0].ref.cidStr,
      })
    })

    it('only returns a dataplane cursor when another bookmark exists', async ({
      network,
      sc,
      bookmarks: { create },
    }) => {
      const { alice, bob } = sc.dids
      for (const post of [
        sc.posts[alice][0],
        sc.posts[alice][1],
        sc.posts[bob][0],
      ]) {
        await create(alice, post.ref)
      }
      await network.processAll()

      const exact = await network.bsky.ctx.dataplane.getActorBookmarks({
        actorDid: alice,
        limit: 3,
      })
      const nonterminal = await network.bsky.ctx.dataplane.getActorBookmarks({
        actorDid: alice,
        limit: 2,
      })

      expect(exact.bookmarks).toHaveLength(3)
      expect(exact.cursor).toBe('')
      expect(nonterminal.bookmarks).toHaveLength(2)
      expect(nonterminal.cursor).not.toBe('')
    })

    it('fills a page after unsupported bookmarked records are filtered', async ({
      network,
      sc,
      bookmarks: { get, create },
    }) => {
      const { db } = network.bsky
      const { alice, bob, carol } = sc.dids
      const older = await sc.post(alice, 'older bookmarked post')
      const newer = await sc.post(alice, 'newer bookmarked post')
      const filtered1 = await sc.post(alice, 'filtered bookmarked post 1')
      const filtered2 = await sc.post(alice, 'filtered bookmarked post 2')
      for (const post of [older, newer, filtered1, filtered2]) {
        await create(alice, post.ref)
      }
      await network.processAll()
      for (const [post, unsupported] of [
        [filtered1, sc.follows[alice][bob]],
        [filtered2, sc.follows[alice][carol]],
      ] as const) {
        await db.db
          .updateTable('bookmark')
          .set({
            subjectUri: unsupported.uriStr,
            subjectCid: unsupported.cidStr,
          })
          .where('subjectUri', '=', post.ref.uriStr)
          .execute()
      }

      const { data } = await get(alice, 2)

      expect(data.bookmarks.map((bookmark) => bookmark.subject.uri)).toEqual([
        newer.ref.uriStr,
        older.ref.uriStr,
      ])
      expect(data.cursor).toBeUndefined()
    })

    it('shows posts and blocked posts correctly', async ({
      network,
      sc,
      bookmarks: { get, create },
    }) => {
      const { alice, bob, carol } = sc.dids
      await create(alice, sc.posts[alice][0].ref)
      await create(alice, sc.posts[bob][0].ref)
      await create(alice, sc.posts[carol][0].ref)

      await create(bob, sc.posts[alice][0].ref)
      await create(bob, sc.posts[carol][0].ref)

      await sc.block(alice, bob)
      await network.processAll()

      const {
        data: { bookmarks: bookmarksA },
      } = await get(alice)
      expect(bookmarksA).toHaveLength(3)
      expect(bookmarksA[0].item.$type).toBe('app.bsky.feed.defs#postView')
      expect(bookmarksA[1].item.$type).toBe('app.bsky.feed.defs#blockedPost')
      expect(bookmarksA[2].item.$type).toBe('app.bsky.feed.defs#postView')
      expect(forSnapshot(bookmarksA)).toMatchSnapshot()

      const {
        data: { bookmarks: bookmarksB },
      } = await get(bob)
      expect(bookmarksB).toHaveLength(2)
      expect(bookmarksB[0].item.$type).toBe('app.bsky.feed.defs#postView')
      expect(bookmarksB[1].item.$type).toBe('app.bsky.feed.defs#blockedPost')
      expect(forSnapshot(bookmarksB)).toMatchSnapshot()
    })
  })
})

const clearPrivateData = async (db: Database) => {
  await db.db.deleteFrom('private_data').execute()
}

const clearBookmarks = async (db: Database) => {
  await db.db.deleteFrom('bookmark').execute()
}

function assertPostViews(
  bookmarks: AppBskyBookmarkGetBookmarks.OutputSchema['bookmarks'],
): asserts bookmarks is (AppBskyBookmarkDefs.BookmarkView & {
  item: $Typed<AppBskyFeedDefs.PostView>
})[] {
  bookmarks.forEach((b) => {
    assert(
      AppBskyFeedDefs.isPostView(b.item),
      `Expected bookmark to be a post view`,
    )
  })
}
