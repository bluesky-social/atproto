import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { type AtpAgent, ids } from '@atproto/api'
import { type SeedClient, TestNetwork, postsSeed } from '@atproto/dev-env'

describe('post views w/ debug field', () => {
  let network: TestNetwork
  let agent: AtpAgent
  let sc: SeedClient

  beforeAll(async () => {
    await using stack = new AsyncDisposableStack()
    network = stack.use(
      await TestNetwork.create({
        dbPostgresSchema: 'bsky_views_posts_debug',
      }),
    )
    agent = network.bsky.getAgent()
    sc = network.getSeedClient()
    await postsSeed(sc)
    const cleanup = stack.move()
    return () => cleanup.disposeAsync()
  })

  beforeEach(async () => network.processAll())
  afterEach(() => {
    network.bsky.ctx.cfg.debugFieldAllowedDids.clear()
  })

  it(`does not include debug field for unauthed requests`, async () => {
    network.bsky.ctx.cfg.debugFieldAllowedDids.add(sc.dids.bob)

    const uris = [sc.posts[sc.dids.alice][0].ref.uriStr]
    const posts = await agent.api.app.bsky.feed.getPosts({ uris })

    const post = posts.data.posts.at(0)
    expect(post?.debug).not.toBeDefined()
  })

  it(`includes debug field for configured user`, async () => {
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

  it(`doesn't include debug field for other users`, async () => {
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
