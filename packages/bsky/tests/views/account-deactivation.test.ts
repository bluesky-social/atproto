import { describe, expect } from 'vitest'
import { ids } from '@atproto/api'
import { postsSeed } from '@atproto/dev-env'
import { networkTestWithSeed } from '../_fixtures.js'

const it = networkTestWithSeed(async (sc) => {
  await postsSeed(sc)
  const { alice } = sc.dids
  await sc.follow(alice, sc.dids.bob)
  await sc.follow(sc.dids.bob, alice)
  await sc.reply(
    alice,
    sc.posts[sc.dids.bob][0].ref,
    sc.posts[sc.dids.bob][0].ref,
    'thanks bob',
  )
  const pdsAgent = sc.network.pds.getAgent()
  await pdsAgent.com.atproto.server.deactivateAccount(
    {},
    { encoding: 'application/json', headers: sc.getHeaders(alice) },
  )
})

describe('bsky account deactivation', () => {
  it.beforeEach(({ network }) => network.processAll())

  it('does not return deactivated profiles', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const attempt = agent.api.app.bsky.actor.getProfile({
      actor: alice,
    })
    await expect(attempt).rejects.toThrow('Account is deactivated')
    const res = await agent.api.app.bsky.actor.getProfiles({
      actors: [sc.dids.alice, sc.dids.bob, sc.dids.carol],
    })
    expect(res.data.profiles.length).toBe(2)
    expect(res.data.profiles.some((p) => p.did === alice)).toBe(false)
  })

  it('does not return deactivated accounts in follows', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const follows = await agent.api.app.bsky.graph.getFollows({
      actor: sc.dids.bob,
    })
    expect(follows.data.follows.some((f) => f.did === alice)).toBe(false)
    const followers = await agent.api.app.bsky.graph.getFollowers({
      actor: sc.dids.bob,
    })
    expect(followers.data.followers.some((f) => f.did === alice)).toBe(false)
  })

  it('does not return posts from deactivated accounts', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const uris = [
      sc.posts[sc.dids.alice][0].ref.uriStr,
      sc.posts[sc.dids.alice][1].ref.uriStr,
      sc.posts[sc.dids.bob][0].ref.uriStr,
      sc.posts[sc.dids.carol][0].ref.uriStr,
      sc.posts[sc.dids.dan][1].ref.uriStr,
      sc.replies[sc.dids.alice][0].ref.uriStr,
    ]
    const res = await agent.api.app.bsky.feed.getPosts({ uris })

    expect(res.data.posts.length).toBe(3)
    expect(res.data.posts.some((p) => p.author.did === alice)).toBe(false)
  })

  it('does not return posts from deactivated in timelines', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const res = await agent.api.app.bsky.feed.getTimeline(
      {},
      {
        headers: await network.serviceHeaders(
          sc.dids.bob,
          ids.AppBskyFeedGetTimeline,
        ),
      },
    )
    expect(res.data.feed.some((p) => p.post.author.did === alice)).toBe(false)
  })
})
