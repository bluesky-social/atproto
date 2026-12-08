import assert from 'node:assert'
import { describe, expect } from 'vitest'
import { AppBskyEmbedRecord, AppBskyFeedDefs, AtUri, ids } from '@atproto/api'
import { basicSeed } from '@atproto/dev-env'
import { networkTestWithSeed } from '../_fixtures.js'
import { assertIsThreadViewPost, forSnapshot } from '../_util.js'

const it = networkTestWithSeed(async (sc) => {
  await basicSeed(sc)
  const { carol, dan } = sc.dids
  // add follows to ensure blocks work even w follows
  await sc.follow(carol, dan)
  await sc.follow(dan, carol)
})
  // Every test sees these replies and dan's block of carol, before the first
  // one reads them. The tests that undo the block create it again.
  .extend('refs', { scope: 'file', auto: true }, async ({ network, sc }) => {
    const pdsAgent = network.pds.getAgent()
    const { alice, carol, dan } = sc.dids
    const aliceReplyToDan = await sc.reply(
      alice,
      sc.posts[dan][0].ref,
      sc.posts[dan][0].ref,
      'alice replies to dan',
    )
    await sc.reply(
      carol,
      sc.posts[dan][0].ref,
      aliceReplyToDan.ref,
      "carol replies to alice's reply to dan",
    )
    const carolReplyToDan = await sc.reply(
      carol,
      sc.posts[dan][0].ref,
      sc.posts[dan][0].ref,
      'carol replies to dan',
    )
    // dan blocks carol
    const danBlockCarol = await pdsAgent.api.app.bsky.graph.block.create(
      { repo: dan },
      { createdAt: new Date().toISOString(), subject: carol },
      sc.getHeaders(dan),
    )
    return {
      aliceReplyToDan,
      carolReplyToDan,
      danBlockCarol,
      danBlockUri: danBlockCarol.uri,
    }
  })
  .extend('modServiceDid', { scope: 'file' }, async ({ network, sc }) => {
    const pdsAgent = network.pds.getAgent()
    const { alice, bob, carol, dan } = sc.dids
    const modServiceDid = network.bsky.ctx.cfg.modServiceDid
    // alice blocks the mod service
    await pdsAgent.app.bsky.graph.block.create(
      { repo: alice },
      { createdAt: new Date().toISOString(), subject: modServiceDid },
      sc.getHeaders(alice),
    )

    const modAgent = network.pds.getAgent()
    await modAgent.login({ identifier: modServiceDid, password: 'hunter2' })
    await modAgent.app.bsky.graph.block.create(
      { repo: modServiceDid },
      { createdAt: new Date().toISOString(), subject: bob },
    )

    const carolList = await sc.createList(carol, 'Blocked viewers', 'mod')
    await sc.addToList(carol, modServiceDid, carolList)
    await pdsAgent.app.bsky.graph.listblock.create(
      { repo: carol },
      { createdAt: new Date().toISOString(), subject: carolList.uriStr },
      sc.getHeaders(carol),
    )

    const modList = await sc.createList(alice, 'Blocked authors', 'mod')
    await sc.addToList(alice, dan, modList)
    await modAgent.app.bsky.graph.listblock.create(
      { repo: modServiceDid },
      { createdAt: new Date().toISOString(), subject: modList.uriStr },
    )
    await network.processAll()
    return modServiceDid
  })

describe('pds views with blocking', () => {
  it.beforeEach(({ network }) => network.processAll())

  it('blocks thread post', async ({ network, sc, refs: { danBlockUri } }) => {
    const agent = network.bsky.getAgent()
    const { carol, dan } = sc.dids
    const { data: threadAlice } = await agent.api.app.bsky.feed.getPostThread(
      { depth: 1, uri: sc.posts[carol][0].ref.uriStr },
      {
        headers: await network.serviceHeaders(
          dan,
          ids.AppBskyFeedGetPostThread,
        ),
      },
    )
    expect(threadAlice).toEqual({
      thread: {
        $type: 'app.bsky.feed.defs#blockedPost',
        uri: sc.posts[carol][0].ref.uriStr,
        blocked: true,
        author: {
          did: carol,
          viewer: {
            blockedBy: false,
            blocking: danBlockUri,
          },
        },
      },
    })
    const { data: threadCarol } = await agent.api.app.bsky.feed.getPostThread(
      { depth: 1, uri: sc.posts[dan][0].ref.uriStr },
      {
        headers: await network.serviceHeaders(
          carol,
          ids.AppBskyFeedGetPostThread,
        ),
      },
    )
    expect(threadCarol).toEqual({
      thread: {
        $type: 'app.bsky.feed.defs#blockedPost',
        uri: sc.posts[dan][0].ref.uriStr,
        blocked: true,
        author: {
          did: dan,
          viewer: {
            blockedBy: true,
          },
        },
      },
    })
  })

  it('blocks thread reply', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, dan } = sc.dids
    // Contains reply by carol
    const { data: thread } = await agent.api.app.bsky.feed.getPostThread(
      { depth: 1, uri: sc.posts[alice][1].ref.uriStr },
      {
        headers: await network.serviceHeaders(
          dan,
          ids.AppBskyFeedGetPostThread,
        ),
      },
    )
    expect(forSnapshot(thread)).toMatchSnapshot()
  })

  it('loads blocked reply as anchor with blocked parent', async ({
    network,
    sc,
    refs: { carolReplyToDan },
  }) => {
    const agent = network.bsky.getAgent()
    const { alice, dan } = sc.dids
    const { data: thread } = await agent.api.app.bsky.feed.getPostThread(
      { depth: 1, uri: carolReplyToDan.ref.uriStr },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyFeedGetPostThread,
        ),
      },
    )

    assertIsThreadViewPost(thread.thread)

    expect(thread.thread.post.uri).toEqual(carolReplyToDan.ref.uriStr)
    expect(thread.thread.parent).toMatchObject({
      $type: 'app.bsky.feed.defs#blockedPost',
      uri: sc.posts[dan][0].ref.uriStr,
    })
  })

  it('blocks thread parent', async ({
    network,
    sc,
    refs: { aliceReplyToDan },
  }) => {
    const agent = network.bsky.getAgent()
    const { carol } = sc.dids
    // Parent is a post by dan
    const { data: thread } = await agent.api.app.bsky.feed.getPostThread(
      { depth: 1, uri: aliceReplyToDan.ref.uriStr },
      {
        headers: await network.serviceHeaders(
          carol,
          ids.AppBskyFeedGetPostThread,
        ),
      },
    )
    expect(forSnapshot(thread)).toMatchSnapshot()
  })

  it('blocks record embeds', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, dan } = sc.dids
    // Contains a deep embed of carol's post, blocked by dan
    const { data: thread } = await agent.api.app.bsky.feed.getPostThread(
      { depth: 0, uri: sc.posts[alice][2].ref.uriStr },
      {
        headers: await network.serviceHeaders(
          dan,
          'app.bsky.feed.getPostThread',
        ),
      },
    )
    expect(forSnapshot(thread)).toMatchSnapshot()
  })

  it('errors on getting author feed', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { carol, dan } = sc.dids
    const attempt1 = agent.api.app.bsky.feed.getAuthorFeed(
      { actor: carol },
      {
        headers: await network.serviceHeaders(
          dan,
          ids.AppBskyFeedGetAuthorFeed,
        ),
      },
    )
    await expect(attempt1).rejects.toMatchObject({
      error: 'BlockedActor',
    })

    const attempt2 = agent.api.app.bsky.feed.getAuthorFeed(
      { actor: dan },
      {
        headers: await network.serviceHeaders(
          carol,
          ids.AppBskyFeedGetAuthorFeed,
        ),
      },
    )
    await expect(attempt2).rejects.toMatchObject({
      error: 'BlockedByActor',
    })
  })

  it('strips blocked users out of getTimeline', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { carol, dan } = sc.dids
    const resCarol = await agent.api.app.bsky.feed.getTimeline(
      { limit: 100 },
      {
        headers: await network.serviceHeaders(
          carol,
          ids.AppBskyFeedGetTimeline,
        ),
      },
    )

    // dan's posts don't appear, nor alice's reply to dan, nor carol's reply to alice (which was a reply to dan)
    expect(
      resCarol.data.feed.some(
        (post) =>
          post.post.author.did === dan ||
          (AppBskyFeedDefs.isPostView(post.reply?.parent) &&
            post.reply.parent.author.did === dan) ||
          post.reply?.grandparentAuthor?.did === dan,
      ),
    ).toBeFalsy()

    const resDan = await agent.api.app.bsky.feed.getTimeline(
      { limit: 100 },
      {
        headers: await network.serviceHeaders(dan, 'app.bsky.feed.getTimeline'),
      },
    )
    expect(
      resDan.data.feed.some(
        (post) =>
          post.post.author.did === carol ||
          (AppBskyFeedDefs.isPostView(post.reply?.parent) &&
            post.reply.parent.author.did === carol) ||
          post.reply?.grandparentAuthor?.did === carol,
      ),
    ).toBeFalsy()
  })

  it('strips blocked users out of getListFeed', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, carol, dan } = sc.dids
    const listRef = await sc.createList(alice, 'test list', 'curate')
    await sc.addToList(alice, alice, listRef)
    await sc.addToList(alice, carol, listRef)
    await sc.addToList(alice, dan, listRef)

    const resCarol = await agent.api.app.bsky.feed.getListFeed(
      { list: listRef.uriStr, limit: 100 },
      {
        headers: await network.serviceHeaders(
          carol,
          ids.AppBskyFeedGetListFeed,
        ),
      },
    )
    expect(
      resCarol.data.feed.some((post) => post.post.author.did === dan),
    ).toBeFalsy()

    const resDan = await agent.api.app.bsky.feed.getListFeed(
      { list: listRef.uriStr, limit: 100 },
      {
        headers: await network.serviceHeaders(dan, ids.AppBskyFeedGetListFeed),
      },
    )
    expect(
      resDan.data.feed.some((post) => post.post.author.did === carol),
    ).toBeFalsy()
  })

  it('returns block status on getProfile', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { carol, dan } = sc.dids
    const resCarol = await agent.api.app.bsky.actor.getProfile(
      { actor: dan },
      {
        headers: await network.serviceHeaders(
          carol,
          ids.AppBskyActorGetProfile,
        ),
      },
    )
    expect(resCarol.data.viewer?.blocking).toBeUndefined()
    expect(resCarol.data.viewer?.blockedBy).toBe(true)

    const resDan = await agent.api.app.bsky.actor.getProfile(
      { actor: carol },
      {
        headers: await network.serviceHeaders(dan, ids.AppBskyActorGetProfile),
      },
    )
    expect(resDan.data.viewer?.blocking).toBeDefined()
    expect(resDan.data.viewer?.blockedBy).toBe(false)
  })

  it('unsets viewer follow state when blocked', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { carol, dan } = sc.dids
    // there are follows between carol and dan
    const { data: profile } = await agent.api.app.bsky.actor.getProfile(
      { actor: carol },
      {
        headers: await network.serviceHeaders(dan, ids.AppBskyActorGetProfile),
      },
    )
    expect(profile.viewer?.following).toBeUndefined()
    expect(profile.viewer?.followedBy).toBeUndefined()
    const { data: result } = await agent.api.app.bsky.graph.getBlocks(
      {},
      { headers: await network.serviceHeaders(dan, ids.AppBskyGraphGetBlocks) },
    )
    const blocked = result.blocks.find((block) => block.did === carol)
    expect(blocked).toBeDefined()
    expect(blocked?.viewer?.following).toBeUndefined()
    expect(blocked?.viewer?.followedBy).toBeUndefined()
  })

  it('returns block status on getProfiles', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, carol, dan } = sc.dids
    const resCarol = await agent.api.app.bsky.actor.getProfiles(
      { actors: [alice, dan] },
      {
        headers: await network.serviceHeaders(
          carol,
          ids.AppBskyActorGetProfiles,
        ),
      },
    )
    expect(resCarol.data.profiles[0].viewer?.blocking).toBeUndefined()
    expect(resCarol.data.profiles[0].viewer?.blockingByList).toBeUndefined()
    expect(resCarol.data.profiles[0].viewer?.blockedBy).toBe(false)
    expect(resCarol.data.profiles[1].viewer?.blocking).toBeUndefined()
    expect(resCarol.data.profiles[1].viewer?.blockingByList).toBeUndefined()
    expect(resCarol.data.profiles[1].viewer?.blockedBy).toBe(true)

    const resDan = await agent.api.app.bsky.actor.getProfiles(
      { actors: [alice, carol] },
      {
        headers: await network.serviceHeaders(dan, ids.AppBskyActorGetProfiles),
      },
    )
    expect(resDan.data.profiles[0].viewer?.blocking).toBeUndefined()
    expect(resDan.data.profiles[0].viewer?.blockingByList).toBeUndefined()
    expect(resDan.data.profiles[0].viewer?.blockedBy).toBe(false)
    expect(resDan.data.profiles[1].viewer?.blocking).toBeDefined()
    expect(resDan.data.profiles[1].viewer?.blockingByList).toBeUndefined()
    expect(resDan.data.profiles[1].viewer?.blockedBy).toBe(false)
  })

  it('does not return block violating follows', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, carol, dan } = sc.dids
    const resCarol = await agent.api.app.bsky.graph.getFollows(
      { actor: carol },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyGraphGetFollows,
        ),
      },
    )
    expect(resCarol.data.follows.some((f) => f.did === dan)).toBe(false)

    const resDan = await agent.api.app.bsky.graph.getFollows(
      { actor: dan },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyGraphGetFollows,
        ),
      },
    )
    expect(resDan.data.follows.some((f) => f.did === carol)).toBe(false)
  })

  it('does not return block violating followers', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, carol, dan } = sc.dids
    const resCarol = await agent.api.app.bsky.graph.getFollowers(
      { actor: carol },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyGraphGetFollowers,
        ),
      },
    )
    expect(resCarol.data.followers.some((f) => f.did === dan)).toBe(false)

    const resDan = await agent.api.app.bsky.graph.getFollowers(
      { actor: dan },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyGraphGetFollowers,
        ),
      },
    )
    expect(resDan.data.followers.some((f) => f.did === carol)).toBe(false)
  })

  it('does not return posts from blocked users', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, carol, dan } = sc.dids
    const alicePost = sc.posts[alice][0].ref.uriStr
    const carolPost = sc.posts[carol][0].ref.uriStr
    const danPost = sc.posts[dan][0].ref.uriStr

    const resCarol = await agent.api.app.bsky.feed.getPosts(
      { uris: [alicePost, carolPost, danPost] },
      { headers: await network.serviceHeaders(carol, ids.AppBskyFeedGetPosts) },
    )
    expect(resCarol.data.posts.some((p) => p.uri === alicePost)).toBe(true)
    expect(resCarol.data.posts.some((p) => p.uri === carolPost)).toBe(true)
    expect(resCarol.data.posts.some((p) => p.uri === danPost)).toBe(false)

    const resDan = await agent.api.app.bsky.feed.getPosts(
      { uris: [alicePost, carolPost, danPost] },
      { headers: await network.serviceHeaders(dan, ids.AppBskyFeedGetPosts) },
    )
    expect(resDan.data.posts.some((p) => p.uri === alicePost)).toBe(true)
    expect(resDan.data.posts.some((p) => p.uri === carolPost)).toBe(false)
    expect(resDan.data.posts.some((p) => p.uri === danPost)).toBe(true)
  })

  it('does not return notifs for blocked accounts', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { carol, dan } = sc.dids
    const resCarol = await agent.api.app.bsky.notification.listNotifications(
      {
        limit: 100,
      },
      {
        headers: await network.serviceHeaders(
          carol,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )
    expect(
      resCarol.data.notifications.some((notif) => notif.author.did === dan),
    ).toBeFalsy()

    const resDan = await agent.api.app.bsky.notification.listNotifications(
      {
        limit: 100,
      },
      {
        headers: await network.serviceHeaders(
          dan,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )
    expect(
      resDan.data.notifications.some((notif) => notif.author.did === carol),
    ).toBeFalsy()
  })

  it('does not return blocked accounts in actor search', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { carol, dan } = sc.dids
    const resCarol = await agent.api.app.bsky.actor.searchActors(
      {
        term: 'dan.test',
      },
      {
        headers: await network.serviceHeaders(
          carol,
          ids.AppBskyActorSearchActors,
        ),
      },
    )
    expect(resCarol.data.actors.some((actor) => actor.did === dan)).toBeFalsy()

    const resDan = await agent.api.app.bsky.actor.searchActors(
      {
        term: 'carol.test',
      },
      {
        headers: await network.serviceHeaders(
          dan,
          ids.AppBskyActorSearchActors,
        ),
      },
    )
    expect(resDan.data.actors.some((actor) => actor.did === carol)).toBeFalsy()
  })

  it('does not return blocked accounts in actor search typeahead', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { carol, dan } = sc.dids
    const resCarol = await agent.api.app.bsky.actor.searchActorsTypeahead(
      {
        term: 'dan.tes',
      },
      {
        headers: await network.serviceHeaders(
          carol,
          ids.AppBskyActorSearchActorsTypeahead,
        ),
      },
    )
    expect(resCarol.data.actors.some((actor) => actor.did === dan)).toBeFalsy()

    const resDan = await agent.api.app.bsky.actor.searchActorsTypeahead(
      {
        term: 'carol.tes',
      },
      {
        headers: await network.serviceHeaders(
          dan,
          ids.AppBskyActorSearchActorsTypeahead,
        ),
      },
    )
    expect(resDan.data.actors.some((actor) => actor.did === carol)).toBeFalsy()
  })

  it('does return blocked accounts in actor search typeahead when term is exact handle', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { carol, dan } = sc.dids
    const resCarol = await agent.api.app.bsky.actor.searchActorsTypeahead(
      {
        term: 'dan.test',
      },
      {
        headers: await network.serviceHeaders(
          carol,
          ids.AppBskyActorSearchActorsTypeahead,
        ),
      },
    )
    expect(resCarol.data.actors.some((actor) => actor.did === dan)).toBeTruthy()

    const resDan = await agent.api.app.bsky.actor.searchActorsTypeahead(
      {
        term: 'carol.test',
      },
      {
        headers: await network.serviceHeaders(
          dan,
          ids.AppBskyActorSearchActorsTypeahead,
        ),
      },
    )
    expect(resDan.data.actors.some((actor) => actor.did === carol)).toBeTruthy()
  })

  it('does not return blocked accounts in get suggestions', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { carol, dan } = sc.dids
    // unfollow so they _would_ show up in suggestions if not for block
    await sc.unfollow(carol, dan)
    await sc.unfollow(dan, carol)
    await network.processAll()

    const resCarol = await agent.api.app.bsky.actor.getSuggestions(
      {
        limit: 100,
      },
      {
        headers: await network.serviceHeaders(
          carol,
          ids.AppBskyActorGetSuggestions,
        ),
      },
    )
    expect(resCarol.data.actors.some((actor) => actor.did === dan)).toBeFalsy()

    const resDan = await agent.api.app.bsky.actor.getSuggestions(
      {
        limit: 100,
      },
      {
        headers: await network.serviceHeaders(
          dan,
          ids.AppBskyActorGetSuggestions,
        ),
      },
    )
    expect(resDan.data.actors.some((actor) => actor.did === carol)).toBeFalsy()
  })

  it('does not serve blocked replies', async ({ network, sc, refs }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const { alice, carol, dan } = sc.dids
    const { aliceReplyToDan, carolReplyToDan } = refs
    const getThreadPostUri = (r) => r?.['post']?.['uri']
    // reply then block
    const { data: replyThenBlock } =
      await agent.api.app.bsky.feed.getPostThread(
        { depth: 1, uri: sc.posts[dan][0].ref.uriStr },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )
    assertIsThreadViewPost(replyThenBlock.thread)

    expect(replyThenBlock.thread.replies?.map(getThreadPostUri)).toEqual([
      aliceReplyToDan.ref.uriStr,
    ])

    // unblock
    await pdsAgent.api.app.bsky.graph.block.delete(
      { repo: dan, rkey: new AtUri(refs.danBlockCarol.uri).rkey },
      sc.getHeaders(dan),
    )
    await network.processAll()
    const { data: unblock } = await agent.api.app.bsky.feed.getPostThread(
      { depth: 1, uri: sc.posts[dan][0].ref.uriStr },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyFeedGetPostThread,
        ),
      },
    )

    assertIsThreadViewPost(unblock.thread)
    expect(unblock.thread.replies?.map(getThreadPostUri)).toEqual([
      carolReplyToDan.ref.uriStr,
      aliceReplyToDan.ref.uriStr,
    ])

    // block then reply
    refs.danBlockCarol = await pdsAgent.api.app.bsky.graph.block.create(
      { repo: dan },
      { createdAt: new Date().toISOString(), subject: carol },
      sc.getHeaders(dan),
    )
    const carolReplyToDan2 = await sc.reply(
      carol,
      sc.posts[dan][1].ref,
      sc.posts[dan][1].ref,
      'carol replies to dan again',
    )
    await network.processAll()
    const { data: blockThenReply } =
      await agent.api.app.bsky.feed.getPostThread(
        { depth: 1, uri: sc.posts[dan][0].ref.uriStr },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )

    assertIsThreadViewPost(blockThenReply.thread)

    expect(replyThenBlock.thread.replies?.map(getThreadPostUri)).toEqual([
      aliceReplyToDan.ref.uriStr,
    ])

    // cleanup
    await pdsAgent.api.app.bsky.feed.post.delete(
      { repo: carol, rkey: carolReplyToDan2.ref.uri.rkey },
      sc.getHeaders(carol),
    )
    await network.processAll()
  })

  it('does not serve blocked embeds to third-party', async ({
    network,
    sc,
    refs,
  }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const { alice, carol, dan } = sc.dids
    // embed then block
    const { data: embedThenBlock } =
      await agent.api.app.bsky.feed.getPostThread(
        { depth: 0, uri: sc.posts[dan][1].ref.uriStr },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )

    assertIsThreadViewPost(embedThenBlock.thread)

    assert(AppBskyEmbedRecord.isView(embedThenBlock.thread.post.embed))
    expect(embedThenBlock.thread.post.embed.record).toMatchObject({
      $type: 'app.bsky.embed.record#viewBlocked',
    })

    // unblock
    await pdsAgent.api.app.bsky.graph.block.delete(
      { repo: dan, rkey: new AtUri(refs.danBlockCarol.uri).rkey },
      sc.getHeaders(dan),
    )
    await network.processAll()
    const { data: unblock } = await agent.api.app.bsky.feed.getPostThread(
      { depth: 0, uri: sc.posts[dan][1].ref.uriStr },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyFeedGetPostThread,
        ),
      },
    )

    assertIsThreadViewPost(unblock.thread)

    assert(AppBskyEmbedRecord.isView(unblock.thread.post?.embed))
    expect(unblock.thread.post?.embed.record).toMatchObject({
      $type: 'app.bsky.embed.record#viewRecord',
    })

    // block then embed
    refs.danBlockCarol = await pdsAgent.api.app.bsky.graph.block.create(
      { repo: dan },
      { createdAt: new Date().toISOString(), subject: carol },
      sc.getHeaders(dan),
    )
    const carolEmbedsDan = await sc.post(
      carol,
      'carol embeds dan',
      undefined,
      undefined,
      sc.posts[dan][0].ref,
    )
    await network.processAll()
    const { data: blockThenEmbed } =
      await agent.api.app.bsky.feed.getPostThread(
        { depth: 0, uri: carolEmbedsDan.ref.uriStr },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )
    assertIsThreadViewPost(blockThenEmbed.thread)
    assert(AppBskyEmbedRecord.isView(blockThenEmbed.thread.post.embed))
    expect(blockThenEmbed.thread.post.embed.record).toMatchObject({
      $type: 'app.bsky.embed.record#viewBlocked',
    })

    // cleanup
    await pdsAgent.api.app.bsky.feed.post.delete(
      { repo: carol, rkey: carolEmbedsDan.ref.uri.rkey },
      sc.getHeaders(carol),
    )
    await network.processAll()
  })

  it('applies third-party blocking rules in feeds.', async ({
    network,
    sc,
    refs: { carolReplyToDan },
  }) => {
    const agent = network.bsky.getAgent()
    const { alice, dan } = sc.dids
    // alice follows carol and dan, block exists between carol and dan.
    const replyBlockedUri = carolReplyToDan.ref.uriStr
    const replyBlockedParentUri = sc.posts[dan][0].ref.uriStr
    const embedBlockedUri = sc.posts[dan][1].ref.uriStr
    const { data: timeline } = await agent.api.app.bsky.feed.getTimeline(
      { limit: 100 },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyFeedGetTimeline,
        ),
      },
    )
    const replyBlockedPost = timeline.feed.find(
      (item) => item.post.uri === replyBlockedUri,
    )
    expect(replyBlockedPost?.reply).toMatchObject({
      root: {
        $type: 'app.bsky.feed.defs#blockedPost',
        uri: replyBlockedParentUri,
      },
      parent: {
        $type: 'app.bsky.feed.defs#blockedPost',
        uri: replyBlockedParentUri,
      },
    })
    const embedBlockedPost = timeline.feed.find(
      (item) => item.post.uri === embedBlockedUri,
    )
    assert(embedBlockedPost)
    assert(AppBskyEmbedRecord.isView(embedBlockedPost.post.embed))
    expect(embedBlockedPost.post.embed.record).toMatchObject({
      $type: 'app.bsky.embed.record#viewBlocked',
    })
  })

  it('returns a list of blocks', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const { alice, carol, dan } = sc.dids
    const danBlockAlice = await pdsAgent.api.app.bsky.graph.block.create(
      { repo: dan },
      { createdAt: new Date().toISOString(), subject: alice },
      sc.getHeaders(dan),
    )

    await network.processAll()

    const res = await agent.api.app.bsky.graph.getBlocks(
      {},
      { headers: await network.serviceHeaders(dan, ids.AppBskyGraphGetBlocks) },
    )
    const dids = res.data.blocks.map((block) => block.did).sort()
    expect(dids).toEqual([alice, carol].sort())

    const exact = await network.bsky.ctx.dataplane.getBlocks({
      actorDid: dan,
      limit: 2,
    })
    const nonterminal = await network.bsky.ctx.dataplane.getBlocks({
      actorDid: dan,
      limit: 1,
    })
    expect(exact.blockUris).toHaveLength(2)
    expect(exact.cursor).toBe('')
    expect(nonterminal.blockUris).toHaveLength(1)
    expect(nonterminal.cursor).not.toBe('')

    await network.bsky.ctx.dataplane.takedownRecord({
      recordUri: danBlockAlice.uri,
    })
    try {
      const filtered = await agent.api.app.bsky.graph.getBlocks(
        { limit: 1 },
        {
          headers: await network.serviceHeaders(dan, ids.AppBskyGraphGetBlocks),
        },
      )
      expect(filtered.data.blocks.map((block) => block.did)).toEqual([carol])
      expect(filtered.data.cursor).toBeUndefined()
    } finally {
      await network.bsky.ctx.dataplane.untakedownRecord({
        recordUri: danBlockAlice.uri,
      })
    }
  })

  it('paginates getBlocks', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { dan } = sc.dids
    const full = await agent.api.app.bsky.graph.getBlocks(
      {},
      { headers: await network.serviceHeaders(dan, ids.AppBskyGraphGetBlocks) },
    )
    const first = await agent.api.app.bsky.graph.getBlocks(
      { limit: 1 },
      { headers: await network.serviceHeaders(dan, ids.AppBskyGraphGetBlocks) },
    )
    const second = await agent.api.app.bsky.graph.getBlocks(
      { cursor: first.data.cursor },
      { headers: await network.serviceHeaders(dan, ids.AppBskyGraphGetBlocks) },
    )
    const combined = [...first.data.blocks, ...second.data.blocks]
    expect(first.data.blocks).toHaveLength(1)
    expect(first.data.cursor).toBeDefined()
    expect(second.data.cursor).toBeUndefined()
    expect(combined).toEqual(full.data.blocks)
  })

  it('returns knownFollowers with blocks filtered', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const carolForAlice = await agent.api.app.bsky.actor.getProfile(
      { actor: bob },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyActorGetProfile,
        ),
      },
    )

    const knownFollowers = carolForAlice.data.viewer?.knownFollowers
    expect(knownFollowers?.count).toBe(1)
    expect(knownFollowers?.followers).toHaveLength(0)
  })

  describe('mod service sees through blocks', () => {
    it.for([
      { issuer: 'service DID', actor: 'alice', block: 'blocked by actor' },
      { issuer: 'labeler service', actor: 'alice', block: 'blocked by actor' },
      { issuer: 'service DID', actor: 'bob', block: 'blocking actor' },
      { issuer: 'labeler service', actor: 'bob', block: 'blocking actor' },
      { issuer: 'service DID', actor: 'carol', block: 'blocked by list' },
      { issuer: 'labeler service', actor: 'carol', block: 'blocked by list' },
      { issuer: 'service DID', actor: 'dan', block: 'blocking by list' },
      { issuer: 'labeler service', actor: 'dan', block: 'blocking by list' },
    ] as const)(
      '$issuer gets author feed when $block',
      async ({ issuer, actor }, { network, sc, modServiceDid }) => {
        const agent = network.bsky.getAgent()
        const options =
          issuer === 'labeler service'
            ? await network.ozone.ctx.appviewAuth(ids.AppBskyFeedGetAuthorFeed)
            : {
                headers: await network.serviceHeaders(
                  modServiceDid,
                  ids.AppBskyFeedGetAuthorFeed,
                ),
              }
        const { data } = await agent.app.bsky.feed.getAuthorFeed(
          { actor: sc.dids[actor], limit: 5, filter: 'posts_no_replies' },
          options,
        )
        expect(data.feed.map(({ post }) => post.uri)).toContain(
          sc.posts[sc.dids[actor]][0].ref.uriStr,
        )
      },
    )

    it('mod service viewer preserves block state on getProfile', async ({
      network,
      sc,
      modServiceDid,
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      // alice blocked the mod service, mod service views alice's profile
      const res = await agent.app.bsky.actor.getProfile(
        { actor: alice },
        {
          headers: await network.serviceHeaders(
            modServiceDid,
            ids.AppBskyActorGetProfile,
          ),
        },
      )
      // block state is still present on the viewer
      expect(res.data.viewer?.blockedBy).toBe(true)
      expect(res.data.viewer?.blocking).toBeUndefined()
    })

    it('mod service sees through blocks on getPostThread', async ({
      network,
      sc,
      modServiceDid,
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      // alice has posts; mod service should see them even though alice blocked mod service
      const { data } = await agent.app.bsky.feed.getPostThread(
        { depth: 1, uri: sc.posts[alice][0].ref.uriStr },
        {
          headers: await network.serviceHeaders(
            modServiceDid,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )
      assertIsThreadViewPost(data.thread)
      expect(data.thread.post.uri).toBe(sc.posts[alice][0].ref.uriStr)
    })

    it('mod service sees through blocks on getPostThreadV2', async ({
      network,
      sc,
      modServiceDid,
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const { data } = await agent.app.bsky.unspecced.getPostThreadV2(
        { anchor: sc.posts[alice][0].ref.uriStr },
        {
          headers: await network.serviceHeaders(
            modServiceDid,
            ids.AppBskyUnspeccedGetPostThreadV2,
          ),
        },
      )
      expect(data.thread).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            uri: sc.posts[alice][0].ref.uriStr,
            depth: 0,
            value: expect.objectContaining({
              $type: 'app.bsky.unspecced.defs#threadItemPost',
            }),
          }),
        ]),
      )
    })
  })
})
