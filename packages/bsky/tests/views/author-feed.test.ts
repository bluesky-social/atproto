import assert from 'node:assert'
import { describe, expect, vi } from 'vitest'
import {
  AppBskyActorProfile,
  AppBskyEmbedGallery,
  AppBskyEmbedImages,
  AppBskyEmbedRecordWithMedia,
  AppBskyEmbedVideo,
  AppBskyFeedDefs,
  type AppBskyFeedGetAuthorFeed,
  AppBskyFeedPost,
  asPredicate,
  ids,
} from '@atproto/api'
import {
  type SeedClient,
  type TestNetwork,
  authorFeedSeed,
} from '@atproto/dev-env'
import { atUri } from '@atproto/lex-schema'
import { Gate } from '../../src/feature-gates/gates.js'
import { app } from '../../src/lexicons/index.js'
import { GetAuthorFeedResponse } from '../../src/proto/bsky_pb.js'
import { uriToDid } from '../../src/util/uris.js'
import { networkTestWithSeed } from '../_fixtures.js'
import {
  forSnapshot,
  paginateAll,
  stripViewer,
  stripViewerFromPost,
} from '../_util.js'

const isValidReplyRef = asPredicate(AppBskyFeedPost.validateReplyRef)
const isValidProfile = asPredicate(AppBskyActorProfile.validateRecord)

const withoutKnownLikers = (item: AppBskyFeedDefs.FeedViewPost) => {
  const result = structuredClone(item)
  removeKnownLikers(result)
  return result
}

const removeKnownLikers = (value: unknown): void => {
  if (!value || typeof value !== 'object') return
  if ('knownLikers' in value) delete value.knownLikers
  Object.values(value).forEach(removeKnownLikers)
}

const it = networkTestWithSeed(async (sc) => {
  vi.spyOn(sc.network.bsky.ctx.featureGatesClient, 'scope').mockImplementation(
    () => ({
      Gate,
      checkGate: (gate) => gate === Gate.KnownLikersFeedEnable,
      checkGates: (gates) =>
        new Map(
          gates.map((gate) => [gate, gate === Gate.KnownLikersFeedEnable]),
        ),
    }),
  )
  await authorFeedSeed(sc)
})

async function createAndPinPost(network: TestNetwork, sc: SeedClient) {
  const pdsAgent = network.pds.getAgent()
  const { alice } = sc.dids
  const post = await sc.post(alice, 'pinned post')
  await network.processAll()

  const profile = await pdsAgent.com.atproto.repo.getRecord({
    repo: alice,
    collection: 'app.bsky.actor.profile',
    rkey: 'self',
  })

  assert(isValidProfile(profile.data.value))

  const newProfile: AppBskyActorProfile.Record = {
    ...profile.data.value,
    pinnedPost: {
      uri: post.ref.uriStr,
      cid: post.ref.cid.toString(),
    },
  }

  await sc.updateProfile(alice, newProfile)

  await network.processAll()

  return post
}

describe('pds author feed views', () => {
  it.beforeEach(({ network }) => network.processAll())

  // @TODO(bsky) blocked by actor takedown via labels.
  // @TODO(bsky) blocked by record takedown via labels.

  it('fetches full author feeds for self (sorted, minimal viewer state).', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob, carol, dan } = sc.dids
    const aliceForAlice = await agent.api.app.bsky.feed.getAuthorFeed(
      { actor: sc.accounts[alice].handle },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyFeedGetAuthorFeed,
        ),
      },
    )

    expect(forSnapshot(aliceForAlice.data.feed)).toMatchSnapshot()

    const bobForBob = await agent.api.app.bsky.feed.getAuthorFeed(
      { actor: sc.accounts[bob].handle },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyFeedGetAuthorFeed,
        ),
      },
    )

    expect(forSnapshot(bobForBob.data.feed)).toMatchSnapshot()

    const carolForCarol = await agent.api.app.bsky.feed.getAuthorFeed(
      { actor: sc.accounts[carol].handle },
      {
        headers: await network.serviceHeaders(
          carol,
          ids.AppBskyFeedGetAuthorFeed,
        ),
      },
    )

    expect(forSnapshot(carolForCarol.data.feed)).toMatchSnapshot()

    const danForDan = await agent.api.app.bsky.feed.getAuthorFeed(
      { actor: sc.accounts[dan].handle },
      {
        headers: await network.serviceHeaders(
          dan,
          ids.AppBskyFeedGetAuthorFeed,
        ),
      },
    )

    expect(forSnapshot(danForDan.data.feed)).toMatchSnapshot()
  })

  it("reflects fetching user's state in the feed.", async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, carol } = sc.dids
    const aliceForCarol = await agent.api.app.bsky.feed.getAuthorFeed(
      { actor: sc.accounts[alice].handle },
      {
        headers: await network.serviceHeaders(
          carol,
          ids.AppBskyFeedGetAuthorFeed,
        ),
      },
    )

    aliceForCarol.data.feed.forEach((postView) => {
      const { viewer, uri } = postView.post
      expect(viewer?.like).toEqual(sc.likes[carol][uri]?.toString())
      expect(viewer?.repost).toEqual(sc.reposts[carol][uri]?.toString())
    })

    expect(forSnapshot(aliceForCarol.data.feed)).toMatchSnapshot()
  })

  it('returns known likers', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob, carol } = sc.dids
    const carolForAlice = await agent.api.app.bsky.feed.getAuthorFeed(
      { actor: sc.accounts[carol].handle },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyFeedGetAuthorFeed,
        ),
      },
    )
    const post = carolForAlice.data.feed.find(
      (item) => item.post.uri === sc.posts[carol][0].ref.uriStr,
    )

    expect(
      post?.post.viewer?.knownLikers?.actors.map((actor) => actor.did),
    ).toEqual([bob])
    expect(post?.post.viewer?.knownLikers?.count).toBe(1)
  })

  it('paginates', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, dan } = sc.dids
    const results = (results: AppBskyFeedGetAuthorFeed.OutputSchema[]) =>
      results.flatMap((res) => res.feed)
    const paginator = async (cursor?: string) => {
      const res = await agent.api.app.bsky.feed.getAuthorFeed(
        {
          actor: sc.accounts[alice].handle,
          cursor,
          limit: 2,
        },
        {
          headers: await network.serviceHeaders(
            dan,
            ids.AppBskyFeedGetAuthorFeed,
          ),
        },
      )
      return res.data
    }

    const paginatedAll = await paginateAll(paginator)
    paginatedAll.forEach((res) =>
      expect(res.feed.length).toBeLessThanOrEqual(2),
    )
    expect(paginatedAll[0].cursor).toBeDefined()
    expect(paginatedAll.at(-1)?.cursor).toBeUndefined()

    const full = await agent.api.app.bsky.feed.getAuthorFeed(
      { actor: sc.accounts[alice].handle },
      {
        headers: await network.serviceHeaders(
          dan,
          ids.AppBskyFeedGetAuthorFeed,
        ),
      },
    )

    expect(full.data.feed.length).toEqual(4)
    expect(results(paginatedAll).map(withoutKnownLikers)).toEqual(
      results([full.data]).map(withoutKnownLikers),
    )

    const exact = await network.bsky.ctx.dataplane.getAuthorFeed({
      actorDid: alice,
      limit: 4,
    })
    const nonterminal = await network.bsky.ctx.dataplane.getAuthorFeed({
      actorDid: alice,
      limit: 2,
    })
    expect(exact.items).toHaveLength(4)
    expect(exact.cursor).toBe('')
    expect(nonterminal.items).toHaveLength(2)
    expect(nonterminal.cursor).not.toBe('')
  })

  it('fills a limited author feed after an entirely filtered page', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { dan } = sc.dids
    const author = await sc.createAccount('author-feed-page-fill', {
      handle: 'author-fill.test',
      email: 'author-feed-page-fill@example.com',
      password: 'hunter2',
    })
    const older = await sc.post(
      author.did,
      'older visible author post',
      undefined,
      undefined,
      undefined,
      { createdAt: '2030-01-01T00:00:00.000Z' },
    )
    const newer = await sc.post(
      author.did,
      'newer visible author post',
      undefined,
      undefined,
      undefined,
      { createdAt: '2030-01-02T00:00:00.000Z' },
    )
    const filtered1 = await sc.post(
      author.did,
      'filtered author post 1',
      undefined,
      undefined,
      undefined,
      { createdAt: '2030-01-03T00:00:00.000Z' },
    )
    const filtered2 = await sc.post(
      author.did,
      'filtered author post 2',
      undefined,
      undefined,
      undefined,
      { createdAt: '2030-01-04T00:00:00.000Z' },
    )
    await network.processAll()
    await network.bsky.ctx.dataplane.takedownRecord({
      recordUri: filtered1.ref.uriStr,
    })
    await network.bsky.ctx.dataplane.takedownRecord({
      recordUri: filtered2.ref.uriStr,
    })

    const { data } = await agent.api.app.bsky.feed.getAuthorFeed(
      { actor: author.did, limit: 2 },
      {
        headers: await network.serviceHeaders(
          dan,
          ids.AppBskyFeedGetAuthorFeed,
        ),
      },
    )

    expect(data.feed.map((item) => item.post.uri)).toEqual([
      newer.ref.uriStr,
      older.ref.uriStr,
    ])
    expect(data.cursor).toBeUndefined()
  })

  it('keeps the post and its original record when a quote uses a handle', async ({
    network,
    sc,
  }) => {
    const { did, handle } = await sc.createAccount('author-refs', {
      handle: 'author-refs.test',
      email: 'author-refs@example.com',
      password: 'hunter2',
    })
    const older = await sc.post(did, 'older post')
    const target = {
      uri: atUri(handle, app.bsky.feed.post.$type, older.ref.uri.rkey),
      cid: older.ref.cidStr,
    }
    const embed = app.bsky.embed.record.$build({ record: target })
    const quote = await sc.post(did, 'quote', undefined, undefined, undefined, {
      embed,
    })
    await sc.updateProfile(
      did,
      app.bsky.actor.profile.$build({ pinnedPost: target }),
    )
    await network.processAll()

    const agent = network.bsky.getAgent()
    const params = { actor: handle, filter: 'posts_and_replies_only' }
    const { data } = await agent.api.app.bsky.feed.getAuthorFeed(params)
    expect(data.feed.map((item) => item.post.uri)).toEqual([
      quote.ref.uriStr,
      older.ref.uriStr,
    ])
    expect(data.feed[0].post).toMatchObject({
      cid: quote.ref.cidStr,
      record: { embed },
      embed: { record: { uri: target.uri, notFound: true } },
    })

    const { data: signedIn } = await agent.api.app.bsky.feed.getAuthorFeed(
      { ...params, includePins: true },
      {
        headers: await network.serviceHeaders(
          did,
          ids.AppBskyFeedGetAuthorFeed,
        ),
      },
    )
    expect(signedIn.feed.map((item) => item.post.uri)).toEqual([
      quote.ref.uriStr,
      older.ref.uriStr,
    ])
    expect(signedIn.feed[1].reason).toBeUndefined()
  })

  it('refills past unusable feed rows without losing the next cursor', async ({
    network,
    sc,
  }) => {
    const { alice } = sc.dids
    const post = sc.posts[alice][0].ref.raw
    const handle = sc.accounts[alice].handle
    const target = atUri(handle, app.bsky.feed.post.$type, 'target')
    const repost = atUri(handle, app.bsky.feed.repost.$type, 'repost')
    using pages = vi
      .spyOn(network.bsky.ctx.dataplane, 'getAuthorFeed')
      .mockResolvedValueOnce(
        new GetAuthorFeedResponse({
          items: [{ uri: target }, { ...post, repost }],
          cursor: 'refill',
        }),
      )
      .mockResolvedValueOnce(
        new GetAuthorFeedResponse({ items: [post], cursor: 'more' }),
      )
    const { data } = await network.bsky
      .getAgent()
      .api.app.bsky.feed.getAuthorFeed({
        actor: alice,
        limit: 2,
      })
    expect(data.feed.map((item) => item.post.uri)).toEqual([post.uri])
    expect(data.cursor).toBe('more')
    expect(pages.mock.calls[1][0].cursor).toBe('refill')
  })

  it('includes authored posts and replies without reposts only when requested', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { eve } = sc.dids
    const { data: defaultFeed } = await agent.api.app.bsky.feed.getAuthorFeed({
      actor: eve,
    })
    const { data: mixedFeed } = await agent.api.app.bsky.feed.getAuthorFeed({
      actor: eve,
      filter: 'posts_with_replies',
    })
    expect(mixedFeed).toEqual(defaultFeed)
    expect(
      mixedFeed.feed.some((item) =>
        AppBskyFeedDefs.isReasonRepost(item.reason),
      ),
    ).toBe(true)

    const hydrateFeedItems = vi.spyOn(
      network.bsky.ctx.hydrator,
      'hydrateFeedItems',
    )
    try {
      const { data } = await agent.api.app.bsky.feed.getAuthorFeed({
        actor: eve,
        filter: 'posts_and_replies_only',
      })
      expect(data.feed).toEqual(
        mixedFeed.feed.filter(
          (item) => !AppBskyFeedDefs.isReasonRepost(item.reason),
        ),
      )
      expect(data.feed.some((item) => item.reply)).toBe(true)
      expect(data.feed.some((item) => !item.reply)).toBe(true)
      expect(data.feed.every((item) => item.post.author.did === eve)).toBe(true)
      expect(hydrateFeedItems).toHaveBeenCalled()
      for (const [items] of hydrateFeedItems.mock.calls) {
        expect(items.every((item) => !item.repost)).toBe(true)
      }
    } finally {
      hydrateFeedItems.mockRestore()
    }
  })

  it('bounds repost scanning and continues to older authored content', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const author = await sc.createAccount('author-feed-reposts', {
      handle: 'author-reposts.test',
      email: 'author-reposts@example.com',
      password: 'hunter2',
    })
    const source = await sc.createAccount('author-feed-repost-source', {
      handle: 'repost-source.test',
      email: 'author-repost-source@example.com',
      password: 'hunter2',
    })
    const post = await sc.post(author.did, 'older authored post')
    await network.processAll()
    const reply = await sc.reply(
      author.did,
      post.ref,
      post.ref,
      'authored reply',
    )
    await network.processAll()
    await sc.repost(author.did, post.ref)
    for (let i = 0; i < 10; i++) {
      const otherPost = await sc.post(source.did, `reposted post ${i}`)
      await sc.repost(author.did, otherPost.ref)
    }
    await network.processAll()

    const getAuthorFeed = vi.spyOn(network.bsky.ctx.dataplane, 'getAuthorFeed')
    try {
      const params = {
        actor: author.did,
        filter: 'posts_and_replies_only',
        limit: 1,
      }
      const { data: first } =
        await agent.api.app.bsky.feed.getAuthorFeed(params)
      expect(first.feed).toEqual([])
      expect(first.cursor).toBeDefined()
      expect(getAuthorFeed).toHaveBeenCalledTimes(10)

      getAuthorFeed.mockClear()
      const { data: second } = await agent.api.app.bsky.feed.getAuthorFeed({
        ...params,
        cursor: first.cursor,
      })
      expect(second.feed.map((item) => item.post.uri)).toEqual([
        reply.ref.uriStr,
      ])
      expect(second.cursor).toBeDefined()
      expect(second.cursor).not.toBe(first.cursor)
      expect(getAuthorFeed).toHaveBeenCalledTimes(2)

      const { data: last } = await agent.api.app.bsky.feed.getAuthorFeed({
        ...params,
        cursor: second.cursor,
      })
      expect(last.feed.map((item) => item.post.uri)).toEqual([post.ref.uriStr])
      expect(last.feed[0].reason).toBeUndefined()
      expect(last.cursor).toBeUndefined()
    } finally {
      getAuthorFeed.mockRestore()
    }
  })

  it('fetches results unauthed.', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const { data: authed } = await agent.api.app.bsky.feed.getAuthorFeed(
      { actor: sc.accounts[alice].handle },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyFeedGetAuthorFeed,
        ),
      },
    )
    const { data: unauthed } = await agent.api.app.bsky.feed.getAuthorFeed({
      actor: sc.accounts[alice].handle,
    })
    expect(unauthed.feed.length).toBeGreaterThan(0)
    expect(unauthed.feed).toEqual(
      authed.feed.map((item) => {
        const result = {
          ...item,
          post: stripViewerFromPost(item.post),
        }
        if (item.reply) {
          result.reply = {
            parent: stripViewerFromPost(item.reply.parent, true),
            root: stripViewerFromPost(item.reply.root, true),
            grandparentAuthor:
              item.reply.grandparentAuthor &&
              stripViewer(item.reply.grandparentAuthor),
          }
        }
        return result
      }),
    )
  })

  it('non-admins blocked by actor takedown.', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, carol } = sc.dids
    const { data: preBlock } = await agent.api.app.bsky.feed.getAuthorFeed(
      { actor: alice },
      {
        headers: await network.serviceHeaders(
          carol,
          ids.AppBskyFeedGetAuthorFeed,
        ),
      },
    )

    expect(preBlock.feed.length).toBeGreaterThan(0)

    await network.bsky.ctx.dataplane.takedownActor({
      did: alice,
    })

    const attemptAsUser = agent.api.app.bsky.feed.getAuthorFeed(
      { actor: alice },
      {
        headers: await network.serviceHeaders(
          carol,
          ids.AppBskyFeedGetAuthorFeed,
        ),
      },
    )
    await expect(attemptAsUser).rejects.toThrow('Profile not found')

    const attemptAsAdmin = await agent.api.app.bsky.feed.getAuthorFeed(
      { actor: alice },
      {
        headers: await network.modServiceHeaders(ids.AppBskyFeedGetAuthorFeed),
      },
    )
    expect(attemptAsAdmin.data.feed.length).toEqual(preBlock.feed.length)

    // Cleanup
    await network.bsky.ctx.dataplane.untakedownActor({
      did: alice,
    })
  })

  it('blocked by record takedown.', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, carol } = sc.dids
    const { data: preBlock } = await agent.api.app.bsky.feed.getAuthorFeed(
      { actor: alice },
      {
        headers: await network.serviceHeaders(
          carol,
          ids.AppBskyFeedGetAuthorFeed,
        ),
      },
    )

    expect(preBlock.feed.length).toBeGreaterThan(0)

    const post = preBlock.feed[0].post

    await network.bsky.ctx.dataplane.takedownRecord({
      recordUri: post.uri,
    })

    const [{ data: postBlockAsUser }, { data: postBlockAsAdmin }] =
      await Promise.all([
        agent.api.app.bsky.feed.getAuthorFeed(
          { actor: alice },
          {
            headers: await network.serviceHeaders(
              carol,
              ids.AppBskyFeedGetAuthorFeed,
            ),
          },
        ),
        agent.api.app.bsky.feed.getAuthorFeed(
          { actor: alice },
          {
            headers: await network.modServiceHeaders(
              ids.AppBskyFeedGetAuthorFeed,
            ),
          },
        ),
      ])

    expect(postBlockAsUser.feed.length).toEqual(preBlock.feed.length - 1)
    expect(postBlockAsUser.feed.map((item) => item.post.uri)).not.toContain(
      post.uri,
    )
    expect(postBlockAsAdmin.feed.length).toEqual(preBlock.feed.length)
    expect(postBlockAsAdmin.feed.map((item) => item.post.uri)).toContain(
      post.uri,
    )

    // Cleanup
    await network.bsky.ctx.dataplane.untakedownRecord({
      recordUri: post.uri,
    })
  })

  it('can filter by posts_with_media', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { bob, carol, dan } = sc.dids
    const { data: carolFeed } = await agent.api.app.bsky.feed.getAuthorFeed({
      actor: carol,
      filter: 'posts_with_media',
    })

    expect(carolFeed.feed.length).toBeGreaterThan(0)
    assert(
      carolFeed.feed.every(({ post }) => {
        const isRecordWithActorMedia =
          AppBskyEmbedRecordWithMedia.isView(post.embed) &&
          AppBskyEmbedImages.isView(post.embed?.media)
        const isActorMedia = AppBskyEmbedImages.isView(post.embed)
        const isFromActor = post.author.did === carol

        return (isRecordWithActorMedia || isActorMedia) && isFromActor
      }),
    )

    const { data: bobFeed } = await agent.api.app.bsky.feed.getAuthorFeed({
      actor: bob,
      filter: 'posts_with_media',
    })

    assert(
      bobFeed.feed.every(({ post }) => {
        return AppBskyEmbedImages.isView(post.embed) && post.author.did === bob
      }),
    )

    const { data: danFeed } = await agent.api.app.bsky.feed.getAuthorFeed({
      actor: dan,
      filter: 'posts_with_media',
    })

    expect(danFeed.feed.length).toEqual(0)
  })

  it('can filter by posts_with_video', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const { bob, carol, dan } = sc.dids
    const { data: carolFeedBefore } =
      await agent.api.app.bsky.feed.getAuthorFeed({
        actor: carol,
        filter: 'posts_with_video',
      })
    expect(carolFeedBefore.feed).toHaveLength(0)

    const { data: video } = await pdsAgent.api.com.atproto.repo.uploadBlob(
      Buffer.from('notarealvideo'),
      {
        headers: sc.getHeaders(sc.dids.carol),
        encoding: 'video/mp4',
      },
    )

    await sc.post(carol, 'video post', undefined, undefined, undefined, {
      embed: {
        $type: 'app.bsky.embed.video',
        video: video.blob,
        alt: 'alt text',
        aspectRatio: { height: 3, width: 4 },
      },
    })
    await network.processAll()

    const { data: carolFeed } = await agent.api.app.bsky.feed.getAuthorFeed({
      actor: carol,
      filter: 'posts_with_video',
    })

    expect(carolFeed.feed).toHaveLength(1)
    expect(
      carolFeed.feed.every(({ post }) => {
        const isRecordWithActorMedia =
          AppBskyEmbedRecordWithMedia.isView(post.embed) &&
          AppBskyEmbedVideo.isView(post.embed?.media)
        const isActorMedia = AppBskyEmbedVideo.isView(post.embed)
        const isFromActor = post.author.did === carol

        return (isRecordWithActorMedia || isActorMedia) && isFromActor
      }),
    ).toBeTruthy()

    const { data: bobFeed } = await agent.api.app.bsky.feed.getAuthorFeed({
      actor: bob,
      filter: 'posts_with_video',
    })

    expect(
      bobFeed.feed.every(({ post }) => {
        return AppBskyEmbedVideo.isView(post.embed) && post.author.did === bob
      }),
    ).toBeTruthy()

    const { data: danFeed } = await agent.api.app.bsky.feed.getAuthorFeed({
      actor: dan,
      filter: 'posts_with_video',
    })

    expect(danFeed.feed.length).toEqual(0)
  })

  it('includes gallery posts in posts_with_media', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const { dan } = sc.dids
    const { data: blob1 } = await pdsAgent.api.com.atproto.repo.uploadBlob(
      Buffer.from('gallery-image-1'),
      {
        headers: sc.getHeaders(sc.dids.dan),
        encoding: 'image/jpeg',
      },
    )
    const { data: blob2 } = await pdsAgent.api.com.atproto.repo.uploadBlob(
      Buffer.from('gallery-image-2'),
      {
        headers: sc.getHeaders(sc.dids.dan),
        encoding: 'image/jpeg',
      },
    )

    await sc.post(dan, 'gallery post', undefined, undefined, undefined, {
      embed: {
        $type: 'app.bsky.embed.gallery',
        items: [
          {
            $type: 'app.bsky.embed.gallery#image',
            image: blob1.blob,
            alt: 'first',
            aspectRatio: { height: 1, width: 1 },
          },
          {
            $type: 'app.bsky.embed.gallery#image',
            image: blob2.blob,
            alt: 'second',
            aspectRatio: { height: 1, width: 1 },
          },
        ],
      },
    })
    await network.processAll()

    const { data: danFeed } = await agent.api.app.bsky.feed.getAuthorFeed({
      actor: dan,
      filter: 'posts_with_media',
    })

    expect(danFeed.feed.length).toEqual(1)
    assert(AppBskyEmbedGallery.isView(danFeed.feed[0].post.embed))
  })

  it('filters by posts_no_replies', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { carol, dan } = sc.dids
    const { data: carolFeed } = await agent.api.app.bsky.feed.getAuthorFeed({
      actor: carol,
      filter: 'posts_no_replies',
    })

    assert(
      carolFeed.feed.every(({ post }) => {
        return (
          (AppBskyFeedPost.isRecord(post.record) && !post.record.reply) ||
          (AppBskyFeedPost.isRecord(post.record) && post.record.reply)
        )
      }),
    )

    const { data: danFeed } = await agent.api.app.bsky.feed.getAuthorFeed({
      actor: dan,
      filter: 'posts_no_replies',
    })

    expect(
      danFeed.feed.every(({ post }) => {
        return (
          (AppBskyFeedPost.isRecord(post.record) && !post.record.reply) ||
          (AppBskyFeedPost.isRecord(post.record) && post.record.reply)
        )
      }),
    ).toBeTruthy()
  })

  it('posts_and_author_threads includes self-replies', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { eve } = sc.dids
    const { data: eveFeed } = await agent.api.app.bsky.feed.getAuthorFeed({
      actor: eve,
      filter: 'posts_and_author_threads',
    })

    expect(eveFeed.feed.length).toEqual(6)
    expect(
      eveFeed.feed.some(({ post }) => {
        const replyByEve =
          AppBskyFeedPost.isRecord(post.record) &&
          post.record.reply &&
          post.author.did === eve
        return replyByEve
      }),
    ).toBeTruthy()
    // does not include eve's replies to fred, even within her own thread.
    expect(
      eveFeed.feed.every(({ post, reply }) => {
        if (
          !post ||
          !AppBskyFeedPost.isRecord(post.record) ||
          !isValidReplyRef(post.record.reply)
        ) {
          return true // not a reply
        }
        const replyToEve = isReplyTo(post.record.reply, eve)
        const replyToReplyByEve =
          reply &&
          AppBskyFeedDefs.isPostView(reply.parent) &&
          AppBskyFeedPost.isRecord(reply.parent.record) &&
          (!isValidReplyRef(reply.parent.record.reply) ||
            isReplyTo(reply.parent.record.reply, eve))
        return replyToEve && replyToReplyByEve
      }),
    ).toBeTruthy()
    // reposts are preserved
    expect(
      eveFeed.feed.some(({ post, reason }) => {
        const repostOfOther =
          reason &&
          AppBskyFeedPost.isRecord(post.record) &&
          post.author.did !== eve
        return repostOfOther
      }),
    ).toBeTruthy()
  })

  describe('pins', () => {
    it('params.includePins = true, pin is in first page of results', async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      await sc.post(alice, 'not pinned post')
      const post = await createAndPinPost(network, sc)
      await sc.post(alice, 'not pinned post')
      await network.processAll()
      const { data } = await agent.api.app.bsky.feed.getAuthorFeed(
        { actor: sc.accounts[alice].handle, includePins: true },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetAuthorFeed,
          ),
        },
      )

      const pinnedPosts = data.feed.filter(
        (item) => item.post.uri === post.ref.uriStr,
      )
      expect(pinnedPosts.length).toEqual(1)

      const pinnedPost = data.feed.at(0)
      expect(pinnedPost?.post?.uri).toEqual(post.ref.uriStr)
      assert(pinnedPost?.post?.viewer?.pinned)
      assert(AppBskyFeedDefs.isReasonPin(pinnedPost?.reason))

      const notPinnedPost = data.feed.at(1)
      expect(notPinnedPost?.post?.viewer?.pinned).toBeFalsy()
      expect(forSnapshot(data.feed)).toMatchSnapshot()
    })

    it('params.includePins = true, pin is NOT in first page of results', async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const post = await createAndPinPost(network, sc)
      await sc.post(alice, 'not pinned post')
      await sc.post(alice, 'not pinned post')
      await network.processAll()
      const { data: page1 } = await agent.api.app.bsky.feed.getAuthorFeed(
        { actor: sc.accounts[alice].handle, includePins: true, limit: 2 },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetAuthorFeed,
          ),
        },
      )

      // exists with `reason`
      const pinnedPost = page1.feed.find(
        (item) => item.post.uri === post.ref.uriStr,
      )
      expect(pinnedPost?.post?.uri).toEqual(post.ref.uriStr)
      assert(pinnedPost?.post?.viewer?.pinned)
      assert(AppBskyFeedDefs.isReasonPin(pinnedPost?.reason))
      expect(forSnapshot(page1.feed)).toMatchSnapshot()

      const { data: page2 } = await agent.api.app.bsky.feed.getAuthorFeed(
        {
          actor: sc.accounts[alice].handle,
          includePins: true,
          cursor: page1.cursor,
        },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetAuthorFeed,
          ),
        },
      )

      // exists without `reason`
      const laterPinnedPost = page2.feed.find(
        (item) => item.post.uri === post.ref.uriStr,
      )
      expect(laterPinnedPost?.post?.uri).toEqual(post.ref.uriStr)
      assert(laterPinnedPost?.post?.viewer?.pinned)
      expect(AppBskyFeedDefs.isReasonPin(laterPinnedPost?.reason)).toBeFalsy()
      expect(forSnapshot(page2.feed)).toMatchSnapshot()
    })

    it('params.includePins = false', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const post = await createAndPinPost(network, sc)
      const { data } = await agent.api.app.bsky.feed.getAuthorFeed(
        { actor: sc.accounts[alice].handle },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetAuthorFeed,
          ),
        },
      )

      // exists without `reason`
      const pinnedPost = data.feed.find(
        (item) => item.post.uri === post.ref.uriStr,
      )
      expect(AppBskyFeedDefs.isReasonPin(pinnedPost?.reason)).toBeFalsy()
      expect(forSnapshot(data.feed)).toMatchSnapshot()
    })

    it("cannot pin someone else's post", async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const pdsAgent = network.pds.getAgent()
      const { alice, bob } = sc.dids
      const bobPost = await sc.post(bob, 'pinned post')
      await sc.post(alice, 'not pinned post')
      await network.processAll()

      const profile = await pdsAgent.com.atproto.repo.getRecord({
        repo: alice,
        collection: 'app.bsky.actor.profile',
        rkey: 'self',
      })

      assert(isValidProfile(profile.data.value))

      const newProfile: AppBskyActorProfile.Record = {
        ...profile.data.value,
        pinnedPost: {
          uri: bobPost.ref.uriStr,
          cid: bobPost.ref.cid.toString(),
        },
      }

      await sc.updateProfile(alice, newProfile)

      await network.processAll()

      const { data } = await agent.api.app.bsky.feed.getAuthorFeed(
        { actor: sc.accounts[alice].handle },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyFeedGetAuthorFeed,
          ),
        },
      )

      const pinnedPost = data.feed.find(
        (item) => item.post.uri === bobPost.ref.uriStr,
      )
      expect(pinnedPost).toBeUndefined()
      expect(forSnapshot(data.feed)).toMatchSnapshot()
    })
  })
})

function isReplyTo(reply: AppBskyFeedPost.ReplyRef, did: string) {
  return uriToDid(reply.root.uri) === did && uriToDid(reply.parent.uri) === did
}
