import { describe, expect } from 'vitest'
import { AtUri, ids } from '@atproto/api'
import { postsSeed } from '@atproto/dev-env'
import { networkTestWithSeed } from '../_fixtures.js'

const it = networkTestWithSeed(async (sc) => {
  await postsSeed(sc)
  const { alice, bob, carol } = sc.dids
  await sc.like(bob, sc.posts[alice][1].ref)
  await sc.like(bob, sc.posts[alice][2].ref)
  await sc.like(bob, sc.posts[carol][0].ref)
})

describe('bsky actor likes feed views', () => {
  it.beforeEach(({ network }) => network.processAll())

  it('returns posts liked by actor', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { bob, carol } = sc.dids
    const {
      data: { feed: bobLikes },
    } = await agent.api.app.bsky.feed.getActorLikes(
      { actor: sc.accounts[bob].handle },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyFeedGetActorLikes,
        ),
      },
    )

    expect(bobLikes).toHaveLength(3)

    await expect(
      agent.api.app.bsky.feed.getActorLikes(
        { actor: sc.accounts[bob].handle },
        {
          headers: await network.serviceHeaders(
            carol,
            ids.AppBskyFeedGetActorLikes,
          ),
        },
      ),
    ).rejects.toThrow('Profile not found')
  })

  it('paginates actor likes and omits the terminal cursor', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { bob } = sc.dids
    const headers = await network.serviceHeaders(
      bob,
      ids.AppBskyFeedGetActorLikes,
    )
    const first = await agent.api.app.bsky.feed.getActorLikes(
      { actor: bob, limit: 2 },
      { headers },
    )
    const second = await agent.api.app.bsky.feed.getActorLikes(
      { actor: bob, limit: 2, cursor: first.data.cursor },
      { headers },
    )

    expect(first.data.feed).toHaveLength(2)
    expect(first.data.cursor).toBeDefined()
    expect(second.data.feed).toHaveLength(1)
    expect(second.data.cursor).toBeUndefined()

    const exact = await network.bsky.ctx.dataplane.getActorLikes({
      actorDid: bob,
      limit: 3,
    })
    const nonterminal = await network.bsky.ctx.dataplane.getActorLikes({
      actorDid: bob,
      limit: 2,
    })
    expect(exact.likes).toHaveLength(3)
    expect(exact.cursor).toBe('')
    expect(nonterminal.likes).toHaveLength(2)
    expect(nonterminal.cursor).not.toBe('')
  })

  it('viewer has blocked author of liked post(s)', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const { alice, bob, carol } = sc.dids
    const olderVisible = await sc.post(carol, 'older visible liked post')
    await sc.like(bob, olderVisible.ref, {
      createdAt: '2000-01-01T00:00:00.000Z',
    })
    const bobBlocksAlice = await pdsAgent.api.app.bsky.graph.block.create(
      {
        repo: bob, // bob blocks alice
      },
      {
        subject: alice,
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(bob),
    )

    await network.processAll()

    const {
      data: { feed },
    } = await agent.api.app.bsky.feed.getActorLikes(
      { actor: sc.accounts[bob].handle, limit: 3 },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyFeedGetActorLikes,
        ),
      },
    )

    expect(feed).toHaveLength(2)
    expect(feed.every((item) => item.post.author.did === carol)).toBe(true)

    // unblock
    await pdsAgent.api.app.bsky.graph.block.delete(
      { repo: bob, rkey: new AtUri(bobBlocksAlice.uri).rkey },
      sc.getHeaders(bob),
    )
  })

  it('liked post author has blocked viewer', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const { alice, bob } = sc.dids
    const aliceBlockBob = await pdsAgent.api.app.bsky.graph.block.create(
      {
        repo: alice, // alice blocks bob
      },
      {
        subject: bob,
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(alice),
    )

    await network.processAll()

    const {
      data: { feed },
    } = await agent.api.app.bsky.feed.getActorLikes(
      { actor: sc.accounts[bob].handle },
      {
        headers: await network.serviceHeaders(
          bob,
          ids.AppBskyFeedGetActorLikes,
        ),
      },
    )

    expect(
      feed.every((item) => {
        return item.post.author.did !== alice
      }),
    ).toBe(true)

    // unblock
    await pdsAgent.api.app.bsky.graph.block.delete(
      { repo: alice, rkey: new AtUri(aliceBlockBob.uri).rkey },
      sc.getHeaders(alice),
    )
  })
})
