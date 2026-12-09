import assert from 'node:assert'
import { describe, expect } from 'vitest'
import {
  AppBskyFeedDefs,
  AppBskyFeedGetPostThread,
  AtUri,
  AtpAgent,
  ids,
} from '@atproto/api'
import { basicSeed } from '@atproto/dev-env'
import { networkTestWithSeed } from '../_fixtures.js'
import {
  assertIsThreadViewPost,
  forSnapshot,
  stripViewerFromThread,
} from '../_util.js'

const it = networkTestWithSeed(async (sc) => {
  await basicSeed(sc)
  const { alice, bob, carol } = sc.dids

  await sc.like(alice, sc.replies[alice][0].ref)
  await sc.like(alice, sc.replies[bob][0].ref)
  await sc.like(alice, sc.replies[carol][0].ref)

  // Add a repost of a reply so that we can confirm myState in the thread
  await sc.repost(bob, sc.replies[alice][0].ref)
})

describe('appview thread views', () => {
  it.beforeEach(({ network }) => network.processAll())

  it('fetches deep post thread', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const thread = await agent.api.app.bsky.feed.getPostThread(
      { uri: sc.posts[alice][1].ref.uriStr },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyFeedGetPostThread,
        ),
      },
    )

    expect(forSnapshot(thread.data.thread)).toMatchSnapshot()
  })

  it('fetches shallow post thread', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const thread = await agent.api.app.bsky.feed.getPostThread(
      { depth: 1, uri: sc.posts[alice][1].ref.uriStr },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyFeedGetPostThread,
        ),
      },
    )

    expect(forSnapshot(thread.data.thread)).toMatchSnapshot()
  })

  it('fetches thread with handle in uri', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const thread = await agent.api.app.bsky.feed.getPostThread(
      {
        depth: 1,
        uri: sc.posts[alice][1].ref.uriStr.replace(
          `at://${alice}`,
          `at://${sc.accounts[alice].handle}`,
        ),
      },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyFeedGetPostThread,
        ),
      },
    )

    expect(forSnapshot(thread.data.thread)).toMatchSnapshot()
  })

  it('fetches ancestors', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const thread = await agent.api.app.bsky.feed.getPostThread(
      { depth: 1, uri: sc.replies[alice][0].ref.uriStr },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyFeedGetPostThread,
        ),
      },
    )

    expect(forSnapshot(thread.data.thread)).toMatchSnapshot()
  })

  it('fails for an unknown post', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { bob } = sc.dids
    const promise = agent.api.app.bsky.feed.getPostThread(
      { uri: 'at://did:example:fake/does.not.exist/self' },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyFeedGetPostThread,
        ),
      },
    )

    await expect(promise).rejects.toThrow(
      AppBskyFeedGetPostThread.NotFoundError,
    )
  })

  it('fetches post thread unauthed', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const { data: authed } = await agent.api.app.bsky.feed.getPostThread(
      { uri: sc.posts[alice][1].ref.uriStr },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyFeedGetPostThread,
        ),
      },
    )
    const { data: unauthed } = await agent.api.app.bsky.feed.getPostThread({
      uri: sc.posts[alice][1].ref.uriStr,
    })
    expect(unauthed.thread).toEqual(stripViewerFromThread(authed.thread))
  })

  it('handles deleted posts correctly', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const alice = sc.dids.alice
    const bob = sc.dids.bob

    const indexes = {
      aliceRoot: -1,
      bobReply: -1,
      aliceReplyReply: -1,
    }

    await sc.post(alice, 'Deletion thread')
    indexes.aliceRoot = sc.posts[alice].length - 1

    await sc.reply(
      bob,
      sc.posts[alice][indexes.aliceRoot].ref,
      sc.posts[alice][indexes.aliceRoot].ref,
      'Reply',
    )
    indexes.bobReply = sc.replies[bob].length - 1
    await sc.reply(
      alice,
      sc.posts[alice][indexes.aliceRoot].ref,
      sc.replies[bob][indexes.bobReply].ref,
      'Reply reply',
    )
    indexes.aliceReplyReply = sc.replies[alice].length - 1
    await network.processAll()

    const thread1 = await agent.api.app.bsky.feed.getPostThread(
      { uri: sc.posts[alice][indexes.aliceRoot].ref.uriStr },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyFeedGetPostThread,
        ),
      },
    )
    expect(forSnapshot(thread1.data.thread)).toMatchSnapshot()

    await sc.deletePost(bob, sc.replies[bob][indexes.bobReply].ref.uri)
    await network.processAll()

    const thread2 = await agent.api.app.bsky.feed.getPostThread(
      { uri: sc.posts[alice][indexes.aliceRoot].ref.uriStr },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyFeedGetPostThread,
        ),
      },
    )
    expect(forSnapshot(thread2.data.thread)).toMatchSnapshot()

    const thread3 = await agent.api.app.bsky.feed.getPostThread(
      { uri: sc.replies[alice][indexes.aliceReplyReply].ref.uriStr },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyFeedGetPostThread,
        ),
      },
    )
    expect(forSnapshot(thread3.data.thread)).toMatchSnapshot()
  })

  it('omits parents and replies w/ different root than anchor post.', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const badRoot = sc.posts[alice][0]
    const goodRoot = await sc.post(alice, 'good root')
    const goodReply1 = await sc.reply(
      alice,
      goodRoot.ref,
      goodRoot.ref,
      'good reply 1',
    )
    const goodReply2 = await sc.reply(
      alice,
      goodRoot.ref,
      goodReply1.ref,
      'good reply 2',
    )
    const badReply = await sc.reply(
      alice,
      badRoot.ref,
      goodReply1.ref,
      'bad reply',
    )
    await network.processAll()
    // good reply doesn't have replies w/ different root
    const { data: goodReply1Thread } =
      await agent.api.app.bsky.feed.getPostThread(
        { uri: goodReply1.ref.uriStr },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )
    assertIsThreadViewPost(goodReply1Thread.thread)
    assertIsThreadViewPost(goodReply1Thread.thread.parent)
    expect(goodReply1Thread.thread.parent.post.uri).toEqual(goodRoot.ref.uriStr)
    expect(
      goodReply1Thread.thread.replies?.map((r) => {
        assertIsThreadViewPost(r)
        return r.post.uri
      }),
    ).toEqual([
      goodReply2.ref.uriStr, // does not contain badReply
    ])
    expect(goodReply1Thread.thread.parent.replies).toBeUndefined()
    // bad reply doesn't have a parent, which would have a different root
    const { data: badReplyThread } =
      await agent.api.app.bsky.feed.getPostThread(
        { uri: badReply.ref.uriStr },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )
    assertIsThreadViewPost(badReplyThread.thread)
    expect(badReplyThread.thread.parent).toBeUndefined() // is not goodReply1
  })

  it('reflects self-labels', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const { data: thread } = await agent.api.app.bsky.feed.getPostThread(
      { uri: sc.posts[alice][0].ref.uriStr },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyFeedGetPostThread,
        ),
      },
    )

    assertIsThreadViewPost(thread.thread)

    const post = thread.thread.post

    const postSelfLabels = post.labels
      ?.filter((label) => label.src === alice)
      .map((label) => label.val)

    expect(postSelfLabels).toEqual(['self-label'])

    const authorSelfLabels = post.author.labels
      ?.filter((label) => label.src === alice)
      .map((label) => label.val)
      .sort()

    expect(authorSelfLabels).toEqual(['self-label-a', 'self-label-b'])
  })

  describe('takedown', () => {
    it('blocks post by actor', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const { alice, bob } = sc.dids
      await network.bsky.ctx.dataplane.takedownActor({
        did: alice,
      })

      // Same as shallow post thread test, minus alice
      const promise = agent.api.app.bsky.feed.getPostThread(
        { depth: 1, uri: sc.posts[alice][1].ref.uriStr },
        {
          headers: await network.serviceHeaders(
            bob,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )

      await expect(promise).rejects.toThrow(
        AppBskyFeedGetPostThread.NotFoundError,
      )

      // Cleanup
      await network.bsky.ctx.dataplane.untakedownActor({
        did: alice,
      })
    })

    it('blocks replies by actor', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const { alice, bob, carol } = sc.dids
      await network.bsky.ctx.dataplane.takedownActor({
        did: carol,
      })

      // Same as deep post thread test, minus carol
      const thread = await agent.api.app.bsky.feed.getPostThread(
        { uri: sc.posts[alice][1].ref.uriStr },
        {
          headers: await network.serviceHeaders(
            bob,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )

      expect(forSnapshot(thread.data.thread)).toMatchSnapshot()

      // Cleanup
      await network.bsky.ctx.dataplane.untakedownActor({
        did: carol,
      })
    })

    it('blocks ancestors by actor', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const { alice, bob } = sc.dids
      await network.bsky.ctx.dataplane.takedownActor({
        did: bob,
      })

      // Same as ancestor post thread test, minus bob
      const thread = await agent.api.app.bsky.feed.getPostThread(
        { depth: 1, uri: sc.replies[alice][0].ref.uriStr },
        {
          headers: await network.serviceHeaders(
            bob,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )

      expect(forSnapshot(thread.data.thread)).toMatchSnapshot()

      // Cleanup
      await network.bsky.ctx.dataplane.untakedownActor({
        did: bob,
      })
    })

    it('blocks post by record', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const { alice, bob } = sc.dids
      const postRef = sc.posts[alice][1].ref
      await network.bsky.ctx.dataplane.takedownRecord({
        recordUri: postRef.uriStr,
      })

      const promise = agent.api.app.bsky.feed.getPostThread(
        { depth: 1, uri: postRef.uriStr },
        {
          headers: await network.serviceHeaders(
            bob,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )

      await expect(promise).rejects.toThrow(
        AppBskyFeedGetPostThread.NotFoundError,
      )

      // Cleanup
      await network.bsky.ctx.dataplane.untakedownRecord({
        recordUri: postRef.uriStr,
      })
    })

    it('blocks ancestors by record', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const { alice, bob } = sc.dids
      const threadPreTakedown = await agent.api.app.bsky.feed.getPostThread(
        { depth: 1, uri: sc.replies[alice][0].ref.uriStr },
        {
          headers: await network.serviceHeaders(
            bob,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )

      assert(AppBskyFeedDefs.isThreadViewPost(threadPreTakedown.data.thread))
      assert(
        AppBskyFeedDefs.isThreadViewPost(threadPreTakedown.data.thread.parent),
      )

      const parent = threadPreTakedown.data.thread.parent.post

      await network.bsky.ctx.dataplane.takedownRecord({
        recordUri: parent.uri,
      })

      // Same as ancestor post thread test, minus parent post
      const thread = await agent.api.app.bsky.feed.getPostThread(
        { depth: 1, uri: sc.replies[alice][0].ref.uriStr },
        {
          headers: await network.serviceHeaders(
            bob,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )

      expect(forSnapshot(thread.data.thread)).toMatchSnapshot()

      // Cleanup
      await network.bsky.ctx.dataplane.untakedownRecord({
        recordUri: parent.uri,
      })
    })

    it('blocks replies by record', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const { alice, bob } = sc.dids
      const threadPreTakedown = await agent.api.app.bsky.feed.getPostThread(
        { uri: sc.posts[alice][1].ref.uriStr },
        {
          headers: await network.serviceHeaders(
            bob,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )

      assert(AppBskyFeedDefs.isThreadViewPost(threadPreTakedown.data.thread))
      assert(
        AppBskyFeedDefs.isThreadViewPost(
          threadPreTakedown.data.thread.replies?.[0],
        ),
      )
      assert(
        AppBskyFeedDefs.isThreadViewPost(
          threadPreTakedown.data.thread.replies?.[1],
        ),
      )
      assert(
        AppBskyFeedDefs.isThreadViewPost(
          threadPreTakedown.data.thread.replies?.[1].replies?.[0],
        ),
      )

      const post1 = threadPreTakedown.data.thread.replies?.[0].post
      const post2 = threadPreTakedown.data.thread.replies?.[1].replies?.[0].post

      await Promise.all(
        [post1, post2].map((post) =>
          network.bsky.ctx.dataplane.takedownRecord({
            recordUri: post.uri,
          }),
        ),
      )

      // Same as deep post thread test, minus some replies
      const thread = await agent.api.app.bsky.feed.getPostThread(
        { uri: sc.posts[alice][1].ref.uriStr },
        {
          headers: await network.serviceHeaders(
            bob,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )

      expect(forSnapshot(thread.data.thread)).toMatchSnapshot()

      // Cleanup
      await Promise.all(
        [post1, post2].map((post) =>
          network.bsky.ctx.dataplane.untakedownRecord({
            recordUri: post.uri,
          }),
        ),
      )
    })
  })

  describe('listblock', () => {
    // bob doesn't follow dan, so the list block applies to him. dan following bob doesn't change that.
    it(`doesn't apply listblock if list was taken down by private takedown`, async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const pdsAgent = network.pds.getAgent()
      const { alice, bob, dan } = sc.dids
      const post = await sc.post(dan, `I'm dan`)
      const reply = await sc.reply(bob, post.ref, post.ref, `hi dan`)

      // alice creates a block list that includes dan
      const listRef = await sc.createList(alice, 'alice blocks', 'mod')
      await sc.addToList(alice, dan, listRef)
      // bob subscribes to that list
      const listblockRef = await pdsAgent.app.bsky.graph.listblock.create(
        { repo: bob },
        {
          subject: listRef.uriStr,
          createdAt: new Date().toISOString(),
        },
        sc.getHeaders(bob),
      )
      await network.processAll()

      const threadBeforeListTakedown = await agent.app.bsky.feed.getPostThread(
        { depth: 1, uri: reply.ref.uriStr },
        {
          headers: await network.serviceHeaders(
            dan,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )
      expect(
        forSnapshot(threadBeforeListTakedown.data.thread),
      ).toMatchSnapshot()

      // Takedown the list
      await network.bsky.ctx.dataplane.takedownRecord({
        recordUri: listRef.uriStr,
      })
      await network.processAll()

      const threadAfterListTakedown = await agent.app.bsky.feed.getPostThread(
        { depth: 1, uri: reply.ref.uriStr },
        {
          headers: await network.serviceHeaders(
            dan,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )
      expect(forSnapshot(threadAfterListTakedown.data.thread)).toMatchSnapshot()

      // Cleanup
      await pdsAgent.app.bsky.graph.listblock.delete(
        { repo: bob, rkey: new AtUri(listblockRef.uri).rkey },
        sc.getHeaders(bob),
      )
      await network.bsky.ctx.dataplane.untakedownRecord({
        recordUri: listRef.uriStr,
      })
      await network.processAll()
    })

    it(`doesn't apply listblock if list was taken down by takedown label`, async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const pdsAgent = network.pds.getAgent()
      const { alice, bob, dan } = sc.dids
      const post = await sc.post(dan, `I'm dan`)
      const reply = await sc.reply(bob, post.ref, post.ref, `hi dan`)

      // alice creates a block list that includes dan
      const listRef = await sc.createList(alice, 'alice blocks', 'mod')
      await sc.addToList(alice, dan, listRef)
      // bob subscribes to that list
      const listblockRef = await pdsAgent.app.bsky.graph.listblock.create(
        { repo: bob },
        {
          subject: listRef.uriStr,
          createdAt: new Date().toISOString(),
        },
        sc.getHeaders(bob),
      )

      await network.processAll()

      const threadBeforeListTakedown = await agent.app.bsky.feed.getPostThread(
        { depth: 1, uri: reply.ref.uriStr },
        {
          headers: await network.serviceHeaders(
            dan,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )
      expect(
        forSnapshot(threadBeforeListTakedown.data.thread),
      ).toMatchSnapshot()

      // Takedown the list
      const src = network.ozone.ctx.cfg.service.did
      const label = {
        src,
        uri: listRef.uriStr,
        cid: '',
        val: '!takedown',
        exp: null,
        neg: false,
        cts: new Date().toISOString(),
      }
      AtpAgent.configure({ appLabelers: [src] })
      await network.bsky.db.db.insertInto('label').values(label).execute()

      const threadAfterListTakedown = await agent.app.bsky.feed.getPostThread(
        { depth: 1, uri: reply.ref.uriStr },
        {
          headers: await network.serviceHeaders(
            dan,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )

      expect(forSnapshot(threadAfterListTakedown.data.thread)).toMatchSnapshot()

      // Cleanup
      await pdsAgent.app.bsky.graph.listblock.delete(
        { repo: bob, rkey: new AtUri(listblockRef.uri).rkey },
        sc.getHeaders(bob),
      )
      await network.bsky.db.db
        .deleteFrom('label')
        .where('src', '=', src)
        .where('uri', '=', listRef.uriStr)
        .execute()
      await network.processAll()
    })
  })
})
