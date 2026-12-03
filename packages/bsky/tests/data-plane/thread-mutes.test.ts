import { describe, expect } from 'vitest'
import { ids } from '@atproto/api'
import { usersTest } from '@atproto/dev-infra/fixtures'

const it = usersTest.extend(
  'thread',
  { scope: 'file' },
  async ({ network, sc }) => {
    const { alice } = sc.dids
    const rootPost = (await sc.post(alice, 'root post')).ref
    const replyPost = (await sc.reply(alice, rootPost, rootPost, 'first reply'))
      .ref
    await network.processAll()
    return { rootPost, replyPost }
  },
)

describe('thread mutes', () => {
  it('mutes threads', async ({ network, sc, thread: { rootPost } }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    await agent.api.app.bsky.graph.muteThread(
      { root: rootPost.uriStr },
      {
        encoding: 'application/json',
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyGraphMuteThread,
        ),
      },
    )
    await network.processAll()
  })

  it('notes that threads are muted in viewer state', async ({
    network,
    sc,
    thread: { rootPost, replyPost },
  }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const res = await agent.api.app.bsky.feed.getPosts(
      {
        uris: [rootPost.uriStr, replyPost.uriStr],
      },
      {
        headers: await network.serviceHeaders(alice, ids.AppBskyFeedGetPosts),
      },
    )
    expect(res.data.posts[0].viewer?.threadMuted).toBe(true)
    expect(res.data.posts[1].viewer?.threadMuted).toBe(true)
  })

  it('prevents notifs from replies', async ({
    network,
    sc,
    thread: { rootPost, replyPost },
  }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    await sc.reply(bob, rootPost, rootPost, 'reply')
    await sc.reply(bob, rootPost, replyPost, 'reply')
    await network.processAll()

    const notifsRes = await agent.api.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )
    expect(notifsRes.data.notifications.length).toBe(0)
  })

  it('prevents notifs from quote posts', async ({
    network,
    sc,
    thread: { rootPost, replyPost },
  }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    await sc.post(bob, 'quote', undefined, undefined, rootPost)
    await sc.post(bob, 'quote', undefined, undefined, replyPost)
    await network.processAll()

    const notifsRes = await agent.api.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )
    expect(notifsRes.data.notifications.length).toBe(0)
  })

  it('prevents notifs from likes', async ({
    network,
    sc,
    thread: { rootPost, replyPost },
  }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    await sc.like(bob, rootPost)
    await sc.like(bob, replyPost)
    await network.processAll()

    const notifsRes = await agent.api.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )
    expect(notifsRes.data.notifications.length).toBe(0)
  })

  it('prevents notifs from reposts', async ({
    network,
    sc,
    thread: { rootPost, replyPost },
  }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    await sc.repost(bob, rootPost)
    await sc.repost(bob, replyPost)
    await network.processAll()

    const notifsRes = await agent.api.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )
    expect(notifsRes.data.notifications.length).toBe(0)
  })

  it('unmutes threads', async ({ network, sc, thread: { rootPost } }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    await agent.api.app.bsky.graph.unmuteThread(
      { root: rootPost.uriStr },
      {
        encoding: 'application/json',
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyGraphUnmuteThread,
        ),
      },
    )
    await network.processAll()
  })

  it('no longer notes that threads are muted in viewer state after unmuting', async ({
    network,
    sc,
    thread: { rootPost, replyPost },
  }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const res = await agent.api.app.bsky.feed.getPosts(
      {
        uris: [rootPost.uriStr, replyPost.uriStr],
      },
      {
        headers: await network.serviceHeaders(alice, ids.AppBskyFeedGetPosts),
      },
    )
    expect(res.data.posts[0].viewer?.threadMuted).toBe(false)
    expect(res.data.posts[1].viewer?.threadMuted).toBe(false)
  })

  it('sends notifications after unmuting', async ({
    network,
    sc,
    thread: { rootPost, replyPost },
  }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    await sc.reply(bob, rootPost, rootPost, 'new reply')
    await sc.reply(bob, rootPost, replyPost, 'new reply')
    await sc.like(bob, rootPost)
    await sc.repost(bob, replyPost)
    await network.processAll()

    const notifsRes = await agent.api.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )
    expect(notifsRes.data.notifications.length).toBe(4)
  })
})
