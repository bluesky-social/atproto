import { describe, expect } from 'vitest'
import { ids } from '@atproto/api'
import { postsTest } from '@atproto/dev-infra/fixtures'

const it = postsTest

describe('post views w/ debug field', () => {
  it.beforeEach(({ network }) => network.processAll())
  it.afterEach(({ network }) => {
    network.bsky.ctx.cfg.debugFieldAllowedDids.clear()
  })

  it(`does not include debug field for unauthed requests`, async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    network.bsky.ctx.cfg.debugFieldAllowedDids.add(sc.dids.bob)

    const uris = [sc.posts[sc.dids.alice][0].ref.uriStr]
    const posts = await agent.api.app.bsky.feed.getPosts({ uris })

    const post = posts.data.posts.at(0)
    expect(post?.debug).not.toBeDefined()
  })

  it(`includes debug field for configured user`, async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    network.bsky.ctx.cfg.debugFieldAllowedDids.add(sc.dids.bob)

    const uris = [sc.posts[sc.dids.alice][0].ref.uriStr]
    const posts = await agent.api.app.bsky.feed.getPosts(
      { uris },
      {
        headers: await network.serviceHeaders(
          sc.dids.bob,
          ids.AppBskyFeedGetPosts,
        ),
      },
    )

    const post = posts.data.posts.at(0)
    expect(post?.debug).toBeDefined()
    expect(typeof post?.debug).toBe('object')
  })

  it(`doesn't include debug field for other users`, async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    network.bsky.ctx.cfg.debugFieldAllowedDids.add(sc.dids.carol)

    const uris = [sc.posts[sc.dids.alice][0].ref.uriStr]
    const posts = await agent.api.app.bsky.feed.getPosts(
      { uris },
      {
        headers: await network.serviceHeaders(
          sc.dids.bob,
          ids.AppBskyFeedGetPosts,
        ),
      },
    )

    const post = posts.data.posts.at(0)
    expect(post?.debug).not.toBeDefined()
  })
})
