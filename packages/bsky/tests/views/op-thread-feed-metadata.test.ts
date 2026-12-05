import { describe, expect } from 'vitest'
import { ids } from '@atproto/api'
import { networkTestWithSeed } from '../_fixtures.js'

const it = networkTestWithSeed(async (sc) => {
  await sc.createAccount('threadop', {
    handle: 'threadop.test',
    email: 'threadop@test.com',
    password: 'threadop-pass',
  })
  await sc.createAccount('viewer', {
    handle: 'viewer.test',
    email: 'viewer@test.com',
    password: 'viewer-pass',
  })
}).extend('thread', { scope: 'file' }, async ({ network, sc }) => {
  const op = sc.dids.threadop
  const viewer = sc.dids.viewer
  await sc.follow(viewer, op)
  const list = await sc.createList(viewer, 'OPs', 'curate')
  await sc.addToList(viewer, op, list)
  const root = await sc.post(op, 'root')
  const first = await sc.reply(op, root.ref, root.ref, 'first')
  const second = await sc.reply(op, root.ref, first.ref, 'second')
  const posts = [root.ref, first.ref, second.ref]
  for (const post of posts) {
    await sc.like(viewer, post)
  }
  await network.processAll()
  return { op, viewer, posts, list }
})

describe('OP thread feed metadata', () => {
  it('exposes canonical numbering on DID-targeted feed requests', async ({
    network,
    thread: { op, viewer, posts, list },
  }) => {
    const agent = network.bsky.getAgent()
    const [authorFeed, timeline, listFeed, actorLikes] = await Promise.all([
      agent.api.app.bsky.feed.getAuthorFeed(
        { actor: op },
        {
          headers: await network.serviceHeaders(
            viewer,
            ids.AppBskyFeedGetAuthorFeed,
          ),
        },
      ),
      agent.api.app.bsky.feed.getTimeline(
        {},
        {
          headers: await network.serviceHeaders(
            viewer,
            ids.AppBskyFeedGetTimeline,
          ),
        },
      ),
      agent.api.app.bsky.feed.getListFeed(
        { list: list.uriStr },
        {
          headers: await network.serviceHeaders(
            viewer,
            ids.AppBskyFeedGetListFeed,
          ),
        },
      ),
      agent.api.app.bsky.feed.getActorLikes(
        { actor: viewer },
        {
          headers: await network.serviceHeaders(
            viewer,
            ids.AppBskyFeedGetActorLikes,
          ),
        },
      ),
    ])

    for (const [name, response] of Object.entries({
      authorFeed,
      timeline,
      listFeed,
      actorLikes,
    })) {
      const byUri = new Map(
        response.data.feed.map((item) => [item.post.uri, item]),
      )
      expect(
        posts.map((post) => {
          const item = byUri.get(post.uriStr)
          return [item?.opThreadPostIndex, item?.opThreadPostCount]
        }),
        name,
      ).toEqual([
        [1, 3],
        [2, 3],
        [3, 3],
      ])
    }
  })
})
