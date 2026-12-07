import { describe, expect, vi } from 'vitest'
import {
  type AppBskyActorDefs,
  type AppBskyNotificationDeclaration,
  type AppBskyNotificationDefs,
  type AppBskyNotificationListActivitySubscriptions,
  type AppBskyNotificationListNotifications,
  type AppBskyNotificationPutPreferencesV2,
  ids,
} from '@atproto/api'
import { type TestNetwork, basicSeed, seedThreadV2 } from '@atproto/dev-env'
import type { DidString } from '@atproto/syntax'
import { NOTIFICATION_REASON } from '../../src/api/app/bsky/notification/constants.js'
import { NotificationFeed } from '../../src/proto/bsky_pb.js'
import { Namespaces } from '../../src/stash.js'
import { networkTestWithSeed } from '../_fixtures.js'
import { forSnapshot, paginateAll } from '../_util.js'

type Database = TestNetwork['bsky']['db']

const clearNotificationSeen = async (db: Database, did: DidString) => {
  const epoch = new Date(0).toISOString()
  await db.db
    .updateTable('actor_state')
    .set({ lastSeenNotifs: epoch })
    .where('did', '=', did)
    .execute()
}

const it = networkTestWithSeed(async (sc) => {
  await basicSeed(sc)
  await sc.createAccount('eve', {
    email: 'eve@test.com',
    handle: 'eve.test',
    password: 'eve-pass',
  })
  await sc.createAccount('fred', {
    email: 'fred@test.com',
    handle: 'fred.test',
    password: 'fred-pass',
  })
  await sc.createAccount('greg', {
    email: 'greg@test.com',
    handle: 'greg.test',
    password: 'greg-pass',
  })
  await sc.createAccount('han', {
    email: 'han@test.com',
    handle: 'han.test',
    password: 'han-pass',
  })
  await sc.createAccount('blocked', {
    email: 'blocked@test.com',
    handle: 'blocked.test',
    password: 'blocked-pass',
  })
})
  .extend(
    'networkOptions',
    { scope: 'file' },
    {
      bsky: {
        threadTagsHide: new Set([seedThreadV2.TAG_HIDE]),
      },
    },
  )
  // Declares, sets and reads activity subscriptions.
  .extend('activity', { scope: 'file' }, ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()

    const declare = async (actor: DidString, value: string) => {
      await pdsAgent.com.atproto.repo.createRecord(
        {
          repo: actor,
          collection: ids.AppBskyNotificationDeclaration,
          rkey: 'self',
          record: {
            allowSubscriptions: value,
          } as AppBskyNotificationDeclaration.Record,
        },
        { headers: sc.getHeaders(actor), encoding: 'application/json' },
      )
    }

    const put = async (
      actor: DidString,
      subject: DidString,
      val: AppBskyNotificationDefs.ActivitySubscription,
    ) =>
      agent.app.bsky.notification.putActivitySubscription(
        {
          subject,
          activitySubscription: val,
        },
        {
          headers: await network.serviceHeaders(
            actor,
            'app.bsky.notification.putActivitySubscription',
          ),
        },
      )

    const list = async (
      actor: DidString,
      params?: AppBskyNotificationListActivitySubscriptions.QueryParams,
    ) =>
      agent.app.bsky.notification.listActivitySubscriptions(params ?? {}, {
        headers: await network.serviceHeaders(
          actor,
          ids.AppBskyNotificationListActivitySubscriptions,
        ),
      })

    const associatedAllowSub = async (actor: string, subject: string) => {
      const { data } = await agent.app.bsky.actor.getProfile(
        { actor: subject },
        {
          headers: await network.serviceHeaders(
            actor,
            ids.AppBskyActorGetProfile,
          ),
        },
      )
      return data.associated?.activitySubscription?.allowSubscriptions
    }

    const viewerActivitySub = async (actor: string, subject: string) => {
      const { data } = await agent.app.bsky.actor.getProfile(
        { actor: subject },
        {
          headers: await network.serviceHeaders(
            actor,
            ids.AppBskyActorGetProfile,
          ),
        },
      )
      return data.viewer?.activitySubscription
    }

    return { declare, put, list, associatedAllowSub, viewerActivitySub }
  })

describe('notification views', () => {
  it.beforeEach(({ network }) => network.processAll())

  const sortNotifs = (
    notifs: AppBskyNotificationListNotifications.Notification[],
  ) => {
    // Need to sort because notification ordering is not well-defined
    return notifs.sort((a, b) => {
      const stableUriA = a.uri.replace(
        /\/did:plc:.+?\//,
        `/${a.author.handle}/`,
      )
      const stableUriB = b.uri.replace(
        /\/did:plc:.+?\//,
        `/${b.author.handle}/`,
      )
      if (stableUriA === stableUriB) {
        return a.indexedAt > b.indexedAt ? -1 : 1
      }
      return stableUriA > stableUriB ? -1 : 1
    })
  }

  it('fetches notification count without a last-seen', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const notifCountAlice =
      await agent.api.app.bsky.notification.getUnreadCount(
        {},
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyNotificationGetUnreadCount,
          ),
        },
      )

    expect(notifCountAlice.data.count).toBe(12)

    const notifCountBob = await agent.api.app.bsky.notification.getUnreadCount(
      {},
      {
        headers: await network.serviceHeaders(
          sc.dids.bob,
          ids.AppBskyNotificationGetUnreadCount,
        ),
      },
    )

    expect(notifCountBob.data.count).toBeGreaterThanOrEqual(3)
  })

  it('generates notifications for all reply ancestors', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    // Add to reply chain, post ancestors: alice -> bob -> alice -> carol.
    // Should have added one notification for each of alice and bob.
    await sc.reply(
      sc.dids.carol,
      sc.posts[alice][1].ref,
      sc.replies[alice][0].ref,
      'indeed',
    )
    await network.processAll()

    const notifCountAlice =
      await agent.api.app.bsky.notification.getUnreadCount(
        {},
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyNotificationGetUnreadCount,
          ),
        },
      )

    expect(notifCountAlice.data.count).toBe(13)

    const notifCountBob = await agent.api.app.bsky.notification.getUnreadCount(
      {},
      {
        headers: await network.serviceHeaders(
          sc.dids.bob,
          ids.AppBskyNotificationGetUnreadCount,
        ),
      },
    )

    expect(notifCountBob.data.count).toBeGreaterThanOrEqual(4)
  })

  it('does not give notifs for a deleted subject', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const root = await sc.post(sc.dids.alice, 'root')
    const first = await sc.reply(sc.dids.bob, root.ref, root.ref, 'first')
    await sc.deletePost(sc.dids.alice, root.ref.uri)
    const second = await sc.reply(sc.dids.carol, root.ref, first.ref, 'second')
    await network.processAll()

    const notifsAlice = await agent.api.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          sc.dids.alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )
    const hasNotif = notifsAlice.data.notifications.some(
      (notif) => notif.uri === second.ref.uriStr,
    )
    expect(hasNotif).toBe(false)

    // cleanup
    await sc.deletePost(sc.dids.bob, first.ref.uri)
    await sc.deletePost(sc.dids.carol, second.ref.uri)
    await network.processAll()
  })

  it('preserves follow-back reasons only in V2 notifications', async ({
    network,
    sc,
  }) => {
    const followbackActor = await sc.createAccount('followback-actor', {
      handle: 'fback1.test',
      email: 'followback-actor@test.com',
      password: 'hunter2hunter2',
    })
    const followbackRecipient = await sc.createAccount('followback-recipient', {
      handle: 'fback2.test',
      email: 'followback-recipient@test.com',
      password: 'hunter2hunter2',
    })

    await sc.follow(followbackActor.did, followbackRecipient.did)
    await network.processAll()
    const followBackRef = await sc.follow(
      followbackRecipient.did,
      followbackActor.did,
    )
    await network.processAll()

    const legacy = await network.bsky.ctx.dataplane.getNotifications({
      actorDid: followbackActor.did,
      limit: 10,
    })
    expect(
      legacy.notifications.find((notif) => notif.uri === followBackRef.uriStr)
        ?.reason,
    ).toBe(NOTIFICATION_REASON.FOLLOW)

    const v2 = await network.bsky.ctx.dataplane.getNotificationsV2({
      actorDid: followbackActor.did,
      feed: NotificationFeed.FOLLOWERS,
      limit: 10,
    })
    expect(
      v2.notifications.find((notif) => notif.uri === followBackRef.uriStr)
        ?.reason,
    ).toBe(NOTIFICATION_REASON.FOLLOW_BACK)
  })

  it('generates notifications for quotes', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    // Dan was quoted by alice
    const notifsDan = await agent.api.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          sc.dids.dan,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )
    expect(
      forSnapshot(sortNotifs(notifsDan.data.notifications)),
    ).toMatchSnapshot()
  })

  it('generates notifications for likes', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const notifsAlice = await agent.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )

    const na = sortNotifs(
      notifsAlice.data.notifications.filter(
        (n) => n.reason === NOTIFICATION_REASON.LIKE,
      ),
    )
    expect(na).toHaveLength(5)
    expect(forSnapshot(na)).toMatchSnapshot()
  })

  it('generates notifications for reposts', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const notifsAlice = await agent.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )

    const na = sortNotifs(
      notifsAlice.data.notifications.filter(
        (n) => n.reason === NOTIFICATION_REASON.REPOST,
      ),
    )
    expect(na).toHaveLength(2)
    expect(forSnapshot(na)).toMatchSnapshot()
  })

  it('generates notifications for likes via repost', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice, carol, dan } = sc.dids
    const op = dan
    const reposter = carol
    const liker = alice
    await sc.like(liker, sc.posts[op][1].ref, {
      via: sc.reposts[reposter][0].raw,
    })
    await network.processAll()

    const notifsOp = await agent.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          op,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )

    const no = sortNotifs(
      notifsOp.data.notifications.filter(
        (n) => n.reason === NOTIFICATION_REASON.LIKE,
      ),
    )
    // Like from `alice` in this test.
    expect(no).toHaveLength(1)
    expect(forSnapshot(no)).toMatchSnapshot()

    const notifsReposter = await agent.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          reposter,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )

    const nr = sortNotifs(
      notifsReposter.data.notifications.filter(
        (n) => n.reason === NOTIFICATION_REASON.LIKE_VIA_REPOST,
      ),
    )
    // Like from `alice` in this test.
    expect(nr).toHaveLength(1)
    expect(forSnapshot(nr)).toMatchSnapshot()
  })

  it('does not generate self notifications for likes via own repost', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { carol, dan } = sc.dids
    const op = dan
    const reposter = carol
    await sc.like(reposter, sc.posts[op][1].ref, {
      via: sc.reposts[reposter][0].raw,
    })
    await network.processAll()

    const notifsOp = await agent.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          op,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )

    const no = sortNotifs(
      notifsOp.data.notifications.filter(
        (n) => n.reason === NOTIFICATION_REASON.LIKE,
      ),
    )
    // Like from `alice` in previous test + `carol` on this test.
    expect(no).toHaveLength(2)
    expect(forSnapshot(no)).toMatchSnapshot()

    const notifsReposter = await agent.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          reposter,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )

    const nr = sortNotifs(
      notifsReposter.data.notifications.filter(
        (n) => n.reason === NOTIFICATION_REASON.LIKE_VIA_REPOST,
      ),
    )
    // Like from `alice` in previous test.
    expect(nr).toHaveLength(1)
    expect(forSnapshot(nr)).toMatchSnapshot()
  })

  it('generates notifications for reposts via repost', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice, carol, dan } = sc.dids
    const op = dan
    const reposter = carol
    const reReposter = alice
    await sc.repost(reReposter, sc.posts[op][1].ref, {
      via: sc.reposts[reposter][0].raw,
    })
    await network.processAll()

    const notifsOp = await agent.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          op,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )

    const no = sortNotifs(
      notifsOp.data.notifications.filter(
        (n) => n.reason === NOTIFICATION_REASON.REPOST,
      ),
    )
    // Repost from `carol` in seeds + `alice` on this test.
    expect(no).toHaveLength(2)
    expect(forSnapshot(no)).toMatchSnapshot()

    const notifsReposter = await agent.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          reposter,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )

    const nr = sortNotifs(
      notifsReposter.data.notifications.filter(
        (n) => n.reason === NOTIFICATION_REASON.REPOST_VIA_REPOST,
      ),
    )
    // Repost from `alice` in this test.
    expect(nr).toHaveLength(1)
    expect(forSnapshot(nr)).toMatchSnapshot()
  })

  it('generates notifications for verification created and removed', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    await sc.verify(
      sc.dids.alice,
      sc.dids.bob,
      sc.accounts[sc.dids.bob].handle,
      sc.profiles[sc.dids.bob].displayName,
    )
    await network.processAll()
    const notifsBob1 = await agent.app.bsky.notification.listNotifications(
      {
        reasons: [NOTIFICATION_REASON.VERIFIED, NOTIFICATION_REASON.UNVERIFIED],
      },
      {
        headers: await network.serviceHeaders(
          sc.dids.bob,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )
    expect(
      forSnapshot(sortNotifs(notifsBob1.data.notifications)),
    ).toMatchSnapshot()

    await sc.unverify(sc.dids.alice, sc.dids.bob)
    await network.processAll()
    const notifsBob2 = await agent.app.bsky.notification.listNotifications(
      {
        reasons: [NOTIFICATION_REASON.VERIFIED, NOTIFICATION_REASON.UNVERIFIED],
      },
      {
        headers: await network.serviceHeaders(
          sc.dids.bob,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )
    expect(
      forSnapshot(sortNotifs(notifsBob2.data.notifications)),
    ).toMatchSnapshot()
  })

  it('fetches notifications without a last-seen', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const notifRes = await agent.api.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )

    const notifs = notifRes.data.notifications
    expect(notifs.length).toBe(13)

    const readStates = notifs.map((notif) => notif.isRead)
    expect(readStates).toEqual(notifs.map((_, i) => i !== 0)) // only first appears unread

    expect(forSnapshot(sortNotifs(notifs))).toMatchSnapshot()
  })

  it('paginates', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const results = (
      results: AppBskyNotificationListNotifications.OutputSchema[],
    ) => sortNotifs(results.flatMap((res) => res.notifications))
    const paginator = async (cursor?: string) => {
      const res = await agent.api.app.bsky.notification.listNotifications(
        { cursor, limit: 6 },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyNotificationListNotifications,
          ),
        },
      )
      return res.data
    }

    const paginatedAll = await paginateAll(paginator)
    paginatedAll.forEach((res) =>
      expect(res.notifications.length).toBeLessThanOrEqual(6),
    )

    const full = await agent.api.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )

    expect(full.data.notifications.length).toEqual(13)
    expect(results(paginatedAll)).toEqual(results([full.data]))
  })

  it('returns a cursor only when more notifications are available', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const exact = await network.bsky.ctx.dataplane.getNotifications({
      actorDid: alice,
      limit: 13,
    })
    expect(exact.notifications).toHaveLength(13)
    expect(exact.cursor).toBe('')

    const over = await network.bsky.ctx.dataplane.getNotifications({
      actorDid: alice,
      limit: 12,
    })
    expect(over.notifications).toHaveLength(12)
    expect(over.cursor).not.toBe('')

    const headers = await network.serviceHeaders(
      alice,
      ids.AppBskyNotificationListNotifications,
    )
    const terminal = await agent.app.bsky.notification.listNotifications(
      { limit: 13 },
      { headers },
    )
    expect(terminal.data.notifications).toHaveLength(13)
    expect(terminal.data.cursor).toBeUndefined()

    const trimmed = await agent.app.bsky.notification.listNotifications(
      { limit: 12 },
      { headers },
    )
    expect(trimmed.data.notifications).toHaveLength(12)
    expect(trimmed.data.cursor).toBeDefined()
  })

  it('fetches notification count with a last-seen', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const db = network.bsky.db
    const { alice } = sc.dids
    const full = await agent.api.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )
    const seenAt = full.data.notifications[3].indexedAt
    await agent.api.app.bsky.notification.updateSeen(
      { seenAt },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationUpdateSeen,
        ),
        encoding: 'application/json',
      },
    )
    const full2 = await agent.api.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )
    expect(full2.data.notifications.length).toBe(full.data.notifications.length)
    expect(full2.data.seenAt).toEqual(seenAt)

    const notifCount = await agent.api.app.bsky.notification.getUnreadCount(
      {},
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationGetUnreadCount,
        ),
      },
    )

    expect(notifCount.data.count).toBe(
      full.data.notifications.filter((n) => n.indexedAt > seenAt).length,
    )
    expect(notifCount.data.count).toBeGreaterThan(0)

    // An older client must not move the timestamp backward.
    await agent.api.app.bsky.notification.updateSeen(
      { seenAt: new Date(0).toISOString() },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationUpdateSeen,
        ),
        encoding: 'application/json',
      },
    )
    const afterOlderUpdate =
      await agent.api.app.bsky.notification.listNotifications(
        {},
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyNotificationListNotifications,
          ),
        },
      )
    expect(afterOlderUpdate.data.seenAt).toEqual(seenAt)
    await clearNotificationSeen(db, alice)
  })

  it('fetches notifications with a last-seen', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const db = network.bsky.db
    const { alice } = sc.dids
    const full = await agent.api.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )
    const seenAt = full.data.notifications[3].indexedAt
    await agent.api.app.bsky.notification.updateSeen(
      { seenAt },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationUpdateSeen,
        ),
        encoding: 'application/json',
      },
    )
    const notifRes = await agent.api.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )

    const notifs = notifRes.data.notifications
    expect(notifs.length).toBe(13)

    const readStates = notifs.map((notif) => notif.isRead)
    expect(readStates).toEqual(notifs.map((n) => n.indexedAt < seenAt))
    await clearNotificationSeen(db, alice)
  })

  it('fetches notifications omitting mentions and replies for taken-down posts', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const postRef1 = sc.replies[sc.dids.carol][0].ref // Reply
    const postRef2 = sc.posts[sc.dids.dan][1].ref // Mention
    await Promise.all(
      [postRef1, postRef2].map((postRef) =>
        network.bsky.ctx.dataplane.takedownRecord({
          recordUri: postRef.uriStr,
        }),
      ),
    )

    const notifRes = await agent.api.app.bsky.notification.listNotifications(
      {},
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )
    const notifCount = await agent.api.app.bsky.notification.getUnreadCount(
      {},
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationGetUnreadCount,
        ),
      },
    )

    const notifs = sortNotifs(notifRes.data.notifications)
    expect(notifs.length).toBe(11)
    expect(forSnapshot(notifs)).toMatchSnapshot()
    expect(notifCount.data.count).toBe(11)

    // Cleanup
    await Promise.all(
      [postRef1, postRef2].map((postRef) =>
        network.bsky.ctx.dataplane.untakedownRecord({
          recordUri: postRef.uriStr,
        }),
      ),
    )
  })

  it('filters notifications by reason', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const res = await agent.app.bsky.notification.listNotifications(
      {
        reasons: [NOTIFICATION_REASON.MENTION],
      },
      {
        headers: await network.serviceHeaders(
          sc.dids.alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )
    expect(res.data.notifications.length).toBe(1)
    expect(forSnapshot(res.data)).toMatchSnapshot()
  })

  it('filters notifications by multiple reasons', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const res = await agent.app.bsky.notification.listNotifications(
      {
        reasons: [NOTIFICATION_REASON.MENTION, NOTIFICATION_REASON.REPLY],
      },
      {
        headers: await network.serviceHeaders(
          sc.dids.alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )
    expect(res.data.notifications.length).toBe(4)
    expect(forSnapshot(res.data)).toMatchSnapshot()
  })

  it('paginates filtered notifications', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const results = (
      results: AppBskyNotificationListNotifications.OutputSchema[],
    ) => sortNotifs(results.flatMap((res) => res.notifications))
    const paginator = async (cursor?: string) => {
      const res = await agent.app.bsky.notification.listNotifications(
        {
          reasons: [NOTIFICATION_REASON.MENTION, NOTIFICATION_REASON.REPLY],
          cursor,
          limit: 2,
        },
        {
          headers: await network.serviceHeaders(
            alice,
            ids.AppBskyNotificationListNotifications,
          ),
        },
      )
      return res.data
    }

    const paginatedAll = await paginateAll(paginator)
    expect(paginatedAll[0].notifications.length).toBeGreaterThan(0)
    paginatedAll.forEach((res) =>
      expect(res.notifications.length).toBeLessThanOrEqual(2),
    )

    const full = await agent.app.bsky.notification.listNotifications(
      { reasons: [NOTIFICATION_REASON.MENTION, NOTIFICATION_REASON.REPLY] },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyNotificationListNotifications,
        ),
      },
    )

    expect(full.data.notifications.length).toBe(4)
    expect(results(paginatedAll)).toEqual(results([full.data]))
  })

  describe('handles hide tag filters', () => {
    it.beforeAll(async ({ network, sc }) => {
      const db = network.bsky.db
      const danPost = await sc.post(sc.dids.dan, 'hello friends')
      await network.processAll()
      const eveReply = await sc.reply(
        sc.dids.eve,
        danPost.ref,
        danPost.ref,
        'no thanks',
      )
      await network.processAll()
      await createTag(db, {
        uri: eveReply.ref.uri.toString(),
        val: seedThreadV2.TAG_HIDE,
      })
    })

    it('filters posts with hide tag', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const { dan } = sc.dids
      const results = await agent.app.bsky.notification.listNotifications(
        { reasons: [NOTIFICATION_REASON.REPLY] },
        {
          headers: await network.serviceHeaders(
            dan,
            ids.AppBskyNotificationListNotifications,
          ),
        },
      )
      expect(results.data.notifications.length).toEqual(0)
      expect(forSnapshot(results.data.notifications)).toMatchSnapshot()
    })

    it('shows posts with hide tag if they are followed', async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const { dan, eve } = sc.dids
      await sc.follow(dan, eve)
      await network.processAll()
      const results = await agent.app.bsky.notification.listNotifications(
        { reasons: [NOTIFICATION_REASON.REPLY] },
        {
          headers: await network.serviceHeaders(
            dan,
            ids.AppBskyNotificationListNotifications,
          ),
        },
      )
      expect(results.data.notifications.length).toEqual(1)
      expect(forSnapshot(results.data.notifications)).toMatchSnapshot()
    })
  })

  // @NOTE Runs on the suite's network, where the tests above leave alice with
  // 13 notifications.
  describe('notifications delay', () => {
    const notificationsDelayMs = 5_000

    it.beforeAll(({ network }) => {
      const delay = vi
        .spyOn(network.bsky.ctx.cfg, 'notificationsDelayMs', 'get')
        .mockReturnValue(notificationsDelayMs)
      // @NOTE: Use fake timers after inserting seed data,
      // to avoid inserting all notifications with the same timestamp.
      vi.useFakeTimers({ toFake: ['Date'] })
      return () => {
        vi.useRealTimers()
        delay.mockRestore()
      }
    })

    it('paginates', async ({ network, sc }) => {
      const agent = network.bsky.getAgent()
      const { alice } = sc.dids
      const firstNotification = await network.bsky.db.db
        .selectFrom('notification')
        .selectAll()
        .limit(1)
        .orderBy('sortAt', 'asc')
        .executeTakeFirstOrThrow()
      // Sets the system time to when the first notification happened.
      // At this point we won't have any notifications that already crossed the delay threshold.
      vi.setSystemTime(new Date(firstNotification.sortAt))

      const results = (
        results: AppBskyNotificationListNotifications.OutputSchema[],
      ) => sortNotifs(results.flatMap((res) => res.notifications))
      const paginator = async (cursor?: string) => {
        const res = await agent.api.app.bsky.notification.listNotifications(
          { cursor, limit: 6 },
          {
            headers: await network.serviceHeaders(
              alice,
              ids.AppBskyNotificationListNotifications,
            ),
          },
        )
        return res.data
      }

      const paginatedAllBeforeDelay = await paginateAll(paginator)
      paginatedAllBeforeDelay.forEach((res) =>
        expect(res.notifications.length).toBe(0),
      )
      const fullBeforeDelay =
        await agent.api.app.bsky.notification.listNotifications(
          {},
          {
            headers: await network.serviceHeaders(
              alice,
              ids.AppBskyNotificationListNotifications,
            ),
          },
        )

      expect(fullBeforeDelay.data.notifications.length).toEqual(0)
      expect(results(paginatedAllBeforeDelay)).toEqual(
        results([fullBeforeDelay.data]),
      )

      const lastNotification = await network.bsky.db.db
        .selectFrom('notification')
        .selectAll()
        .limit(1)
        .orderBy('sortAt', 'desc')
        .executeTakeFirstOrThrow()
      // Sets the system time to when the last notification happened and the delay has elapsed.
      // At this point we all notifications already crossed the delay threshold.
      vi.setSystemTime(
        new Date(
          new Date(lastNotification.sortAt).getTime() +
            notificationsDelayMs +
            1,
        ),
      )

      const paginatedAllAfterDelay = await paginateAll(paginator)
      paginatedAllAfterDelay.forEach((res) =>
        expect(res.notifications.length).toBeLessThanOrEqual(6),
      )
      const fullAfterDelay =
        await agent.api.app.bsky.notification.listNotifications(
          {},
          {
            headers: await network.serviceHeaders(
              alice,
              ids.AppBskyNotificationListNotifications,
            ),
          },
        )

      expect(fullAfterDelay.data.notifications.length).toEqual(13)
      expect(results(paginatedAllAfterDelay)).toEqual(
        results([fullAfterDelay.data]),
      )
    })
  })

  describe('preferences v2', () => {
    it.beforeEach(async ({ network }) => {
      // Drain pending bsync ops before clearing, so a stale op can't land
      // after the reset.
      await network.processAll()
      await clearPrivateData(network.bsky.db)
    })

    // Defaults
    const fp: AppBskyNotificationDefs.FilterablePreference = {
      include: 'all',
      list: true,
      push: true,
    }
    const p: AppBskyNotificationDefs.Preference = {
      list: true,
      push: true,
    }
    const cp: AppBskyNotificationDefs.ChatPreference = {
      include: 'all',
      push: true,
    }

    it('gets preferences filling up with the defaults', async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const db = network.bsky.db
      const actorDid = sc.dids.carol

      const getAndAssert = async (
        expectedApi: AppBskyNotificationDefs.Preferences,
        expectedDb: AppBskyNotificationDefs.Preferences | undefined,
      ) => {
        const { data } = await agent.app.bsky.notification.getPreferences(
          {},
          {
            headers: await network.serviceHeaders(
              actorDid,
              ids.AppBskyNotificationGetPreferences,
            ),
          },
        )
        expect(data.preferences).toStrictEqual(expectedApi)

        const dbResult = await db.db
          .selectFrom('private_data')
          .selectAll()
          .where('actorDid', '=', actorDid)
          .where(
            'namespace',
            '=',
            Namespaces.AppBskyNotificationDefsPreferences.$type,
          )
          .where('key', '=', 'self')
          .executeTakeFirst()
        if (dbResult === undefined) {
          expect(dbResult).toBe(expectedDb)
        } else {
          expect(dbResult).toStrictEqual({
            actorDid: actorDid,
            namespace: Namespaces.AppBskyNotificationDefsPreferences.$type,
            key: 'self',
            indexedAt: expect.any(String),
            payload: expect.anything(), // Better to compare payload parsed.
            updatedAt: expect.any(String),
          })
          expect(JSON.parse(dbResult.payload)).toStrictEqual({
            $type: Namespaces.AppBskyNotificationDefsPreferences.$type,
            ...expectedDb,
          })
        }
      }

      const expectedApi0: AppBskyNotificationDefs.Preferences = {
        chat: cp,
        follow: fp,
        like: fp,
        likeViaRepost: fp,
        mention: fp,
        quote: fp,
        reply: fp,
        repost: fp,
        repostViaRepost: fp,
        starterpackJoined: p,
        subscribedPost: p,
        unverified: p,
        verified: p,
      }
      // The user has no preferences set yet, so nothing stored.
      const expectedDb0 = undefined
      await getAndAssert(expectedApi0, expectedDb0)

      await agent.app.bsky.notification.putPreferencesV2(
        { verified: { list: false, push: false } },
        {
          encoding: 'application/json',
          headers: await network.serviceHeaders(
            actorDid,
            ids.AppBskyNotificationPutPreferencesV2,
          ),
        },
      )
      await network.processAll()

      const expectedApi1: AppBskyNotificationDefs.Preferences = {
        chat: cp,
        follow: fp,
        like: fp,
        likeViaRepost: fp,
        mention: fp,
        quote: fp,
        reply: fp,
        repost: fp,
        repostViaRepost: fp,
        starterpackJoined: p,
        subscribedPost: p,
        unverified: p,
        verified: { list: false, push: false },
      }
      // Stored all the defaults.
      const expectedDb1 = expectedApi1
      await getAndAssert(expectedApi1, expectedDb1)
    })

    it('maps legacy priority onto granular preferences', async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const actorDid = sc.dids.carol
      const headers = await network.serviceHeaders(
        actorDid,
        ids.AppBskyNotificationPutPreferencesV2,
      )
      await agent.app.bsky.notification.putPreferencesV2(
        {
          reply: { include: 'all', list: false, push: false },
          mention: { include: 'all', list: false, push: true },
          quote: { include: 'all', list: true, push: false },
          verified: { list: false, push: false },
        },
        { encoding: 'application/json', headers },
      )
      await network.processAll()

      await agent.app.bsky.notification.putPreferences(
        { priority: true },
        {
          encoding: 'application/json',
          headers: await network.serviceHeaders(
            actorDid,
            ids.AppBskyNotificationPutPreferences,
          ),
        },
      )
      await network.processAll()

      const preferences = await agent.app.bsky.notification.getPreferences(
        {},
        {
          headers: await network.serviceHeaders(
            actorDid,
            ids.AppBskyNotificationGetPreferences,
          ),
        },
      )
      expect(preferences.data.preferences).toMatchObject({
        reply: { include: 'follows', list: false, push: false },
        mention: { include: 'follows', list: false, push: true },
        quote: { include: 'follows', list: true, push: false },
        verified: { list: false, push: false },
      })
    })

    it('stores the preferences setting the defaults', async ({
      network,
      sc,
    }) => {
      const agent = network.bsky.getAgent()
      const db = network.bsky.db
      const actorDid = sc.dids.carol

      const putAndAssert = async (
        input: AppBskyNotificationPutPreferencesV2.InputSchema,
        expected: AppBskyNotificationDefs.Preferences,
      ) => {
        const { data } = await agent.app.bsky.notification.putPreferencesV2(
          input,
          {
            encoding: 'application/json',
            headers: await network.serviceHeaders(
              actorDid,
              'app.bsky.notification.putPreferencesV2',
            ),
          },
        )
        await network.processAll()
        expect(data.preferences).toStrictEqual(expected)

        const dbResult = await db.db
          .selectFrom('private_data')
          .selectAll()
          .where('actorDid', '=', actorDid)
          .where(
            'namespace',
            '=',
            Namespaces.AppBskyNotificationDefsPreferences.$type,
          )
          .where('key', '=', 'self')
          .executeTakeFirstOrThrow()
        expect(dbResult).toStrictEqual({
          actorDid: actorDid,
          namespace: Namespaces.AppBskyNotificationDefsPreferences.$type,
          key: 'self',
          indexedAt: expect.any(String),
          payload: expect.anything(), // Better to compare payload parsed.
          updatedAt: expect.any(String),
        })
        expect(JSON.parse(dbResult.payload)).toStrictEqual({
          ...expected,
          $type: Namespaces.AppBskyNotificationDefsPreferences.$type,
        })
      }

      const input0 = {
        chat: {
          push: false,
          include: 'accepted',
        },
        injected: true,
      }
      const expected0: AppBskyNotificationDefs.Preferences = {
        // chat is deprecated: input is ignored and the default is always returned.
        chat: cp,
        follow: fp,
        like: fp,
        likeViaRepost: fp,
        mention: fp,
        quote: fp,
        reply: fp,
        repost: fp,
        repostViaRepost: fp,
        starterpackJoined: p,
        subscribedPost: p,
        unverified: p,
        verified: p,
      }
      await putAndAssert(input0, expected0)

      const input1 = {
        mention: {
          list: false,
          push: false,
          include: 'follows',
        },
      }
      const expected1: AppBskyNotificationDefs.Preferences = {
        // chat is deprecated: input is ignored and the default is always returned.
        chat: cp,
        follow: fp,
        like: fp,
        likeViaRepost: fp,
        mention: input1.mention,
        quote: fp,
        reply: fp,
        repost: fp,
        repostViaRepost: fp,
        starterpackJoined: p,
        subscribedPost: p,
        unverified: p,
        verified: p,
      }
      await putAndAssert(input1, expected1)
    })
  })

  describe('activity subscriptions', () => {
    const sortProfiles = (profiles: AppBskyActorDefs.ProfileView[]) => {
      return profiles.sort((a, b) => (a.handle > b.handle ? 1 : -1))
    }

    it.beforeAll(async ({ network, sc, activity: { declare } }) => {
      const { alice, bob, carol, dan, eve, fred, greg, blocked } = sc.dids
      // 'none' declaration.
      await declare(bob, 'none')

      // 'mutuals' declaration and both follow.
      await declare(carol, 'mutuals')
      await sc.follow(alice, carol)
      await sc.follow(carol, alice)

      // 'mutuals' declaration but only actor follows.
      await declare(dan, 'mutuals')
      await sc.follow(alice, dan)

      // 'mutuals' declaration but only subject follows.
      await declare(eve, 'mutuals')
      await sc.follow(eve, alice)

      // 'followers' declaration and viewer follows.
      await declare(fred, 'followers')
      await sc.follow(alice, fred)

      // 'followers' declaration but viewer does not follow.
      await declare(greg, 'followers')

      // blocked.
      await declare(blocked, 'followers')
      await sc.block(alice, blocked)

      await network.processAll()
    })

    it.beforeEach(async ({ network }) => {
      // Drain pending bsync ops before clearing, so a stale op can't land
      // after the reset.
      await network.processAll()
      await clearActivitySubscription(network.bsky.db)
    })

    it('lists an empty list of subscriptions', async ({
      sc,
      activity: { list },
    }) => {
      const { alice } = sc.dids
      const actorDid = alice

      const { data } = await list(actorDid)

      expect(data.cursor).toBeUndefined()
      expect(data.subscriptions).toHaveLength(0)
    })

    it('does not allow subscribing to self', async ({
      sc,
      activity: { put },
    }) => {
      const { alice } = sc.dids
      const actorDid = alice
      const promise = put(actorDid, actorDid, { post: true, reply: false })

      await expect(promise).rejects.toThrow('Cannot subscribe to own activity')
    })

    it('inserts a subscription entry if it does not exist', async ({
      network,
      sc,
      activity: { put, list },
    }) => {
      const { alice, fred } = sc.dids
      const actorDid = alice
      const subjectDid = fred
      const val = { post: true, reply: false }

      const { data: createData } = await put(actorDid, subjectDid, val)
      expect(createData).toStrictEqual({
        subject: subjectDid,
        activitySubscription: val,
      })
      await network.processAll()

      const { data: listData } = await list(actorDid)
      expect(listData).toEqual({
        subscriptions: [
          expect.objectContaining({
            did: subjectDid,
            viewer: expect.objectContaining({ activitySubscription: val }),
          }),
        ],
      })
    })

    it('updates a subscription entry if it exists', async ({
      network,
      sc,
      activity: { put, list },
    }) => {
      const { alice, fred } = sc.dids
      const actorDid = alice
      const subjectDid = fred
      const valCreate = { post: true, reply: false }
      const valUpdate = { post: false, reply: true }

      const { data: createData } = await put(actorDid, subjectDid, valCreate)
      expect(createData).toStrictEqual({
        subject: subjectDid,
        activitySubscription: valCreate,
      })
      await network.processAll()

      const { data: updateData } = await put(actorDid, subjectDid, valUpdate)
      expect(updateData).toStrictEqual({
        subject: subjectDid,
        activitySubscription: valUpdate,
      })
      await network.processAll()

      const { data: listData } = await list(actorDid)
      expect(listData).toEqual({
        subscriptions: [
          expect.objectContaining({
            did: subjectDid,
            viewer: expect.objectContaining({
              activitySubscription: valUpdate,
            }),
          }),
        ],
      })
    })

    it('deletes a subscription entry when all options are turned off', async ({
      network,
      sc,
      activity: { put, list },
    }) => {
      const { alice, fred } = sc.dids
      const actorDid = alice
      const subjectDid = fred
      const valCreate = { post: true, reply: false }
      const valDelete = { post: false, reply: false }

      await put(actorDid, subjectDid, valCreate)
      await network.processAll()
      const { data: list0 } = await list(actorDid)
      expect(list0.subscriptions).toHaveLength(1)

      await put(actorDid, subjectDid, valDelete)
      await network.processAll()
      const { data: list1 } = await list(actorDid)
      expect(list1.subscriptions).toHaveLength(0)
    })

    it('paginates', async ({ network, sc, activity: { put, list } }) => {
      const { alice, bob, carol, dan, eve, fred, blocked } = sc.dids
      const actorDid = alice
      const limit = 2
      const val = { post: true, reply: false }

      await put(actorDid, bob, val)
      await put(actorDid, carol, val)
      await put(actorDid, dan, val)
      await put(actorDid, eve, val)
      await put(actorDid, fred, val)
      await put(actorDid, blocked, val) // blocked is removed from the list.
      await network.processAll()

      const exact =
        await network.bsky.ctx.dataplane.getActivitySubscriptionDids({
          actorDid,
          limit: 6,
        })
      expect(exact.dids).toHaveLength(6)
      expect(exact.cursor).toBe('')

      const over = await network.bsky.ctx.dataplane.getActivitySubscriptionDids(
        {
          actorDid,
          limit: 5,
        },
      )
      expect(over.dids).toHaveLength(5)
      expect(over.cursor).not.toBe('')

      // The blocked subscriber is filtered out, so this page is short of the
      // requested limit and carries a cursor onto the remaining subscriber.
      const filtered = await list(actorDid, { limit: 5 })
      expect(filtered.data.subscriptions).toHaveLength(4)
      expect(filtered.data.cursor).toBeDefined()

      const terminal = await list(actorDid, {
        limit: 5,
        cursor: filtered.data.cursor,
      })
      expect(terminal.data.subscriptions).toHaveLength(1)
      expect(terminal.data.cursor).toBeUndefined()

      const trimmed = await list(actorDid, { limit: 4 })
      expect(trimmed.data.subscriptions).toHaveLength(3)
      expect(trimmed.data.cursor).toBeDefined()

      const results = (
        results: AppBskyNotificationListActivitySubscriptions.OutputSchema[],
      ) =>
        sortProfiles(
          results.flatMap(
            (res: AppBskyNotificationListActivitySubscriptions.OutputSchema) =>
              res.subscriptions,
          ),
        )
      const paginator = async (cursor?: string) => {
        const { data } = await list(actorDid, { cursor, limit })
        return data
      }

      const paginatedAll = await paginateAll(paginator)
      expect(paginatedAll[0].subscriptions.length).toBeGreaterThan(0)
      paginatedAll.forEach((res) =>
        expect(res.subscriptions.length).toBeLessThanOrEqual(limit),
      )

      const full = await list(actorDid)
      expect(full.data.subscriptions.length).toEqual(5)
      expect(results(paginatedAll)).toEqual(results([full.data]))
    })

    it('gets the declaration record', async ({ network, sc }) => {
      const pdsAgent = network.pds.getAgent()
      const { carol } = sc.dids
      const declaration = await pdsAgent.com.atproto.repo.getRecord({
        repo: carol,
        collection: 'app.bsky.notification.declaration',
        rkey: 'self',
      })

      expect(declaration.data.value.allowSubscriptions).toEqual('mutuals')
    })

    describe('activity subscription declaration', () => {
      it('includes the declaration in the profile view', async ({
        sc,
        activity: { associatedAllowSub },
      }) => {
        const { alice, bob, carol, dan, eve, fred, greg } = sc.dids
        await expect(associatedAllowSub(alice, bob)).resolves.toBe('none')
        await expect(associatedAllowSub(alice, carol)).resolves.toBe('mutuals')
        await expect(associatedAllowSub(alice, dan)).resolves.toBe('mutuals')
        await expect(associatedAllowSub(alice, eve)).resolves.toBe('mutuals')
        await expect(associatedAllowSub(alice, fred)).resolves.toBe('followers')
        await expect(associatedAllowSub(alice, greg)).resolves.toBe('followers')
      })
    })

    describe('activity subscription viewer state', () => {
      it('includes the relationship in the profile view', async ({
        network,
        sc,
        activity: { put, viewerActivitySub },
      }) => {
        const { alice, bob, carol, dan, eve, fred, greg, han } = sc.dids
        const viewer = alice
        const val = { post: true, reply: true }

        // 'none' declaration.
        await put(viewer, bob, val)
        await network.processAll()
        await expect(viewerActivitySub(viewer, bob)).resolves.toBeUndefined()

        // 'mutuals' declaration and both follow.
        await put(viewer, carol, val)
        await network.processAll()
        await expect(viewerActivitySub(viewer, carol)).resolves.toStrictEqual(
          val,
        )

        // 'mutuals' declaration but only actor follows.
        await put(viewer, dan, val)
        await network.processAll()
        await expect(viewerActivitySub(viewer, dan)).resolves.toBeUndefined()

        // 'mutuals' declaration but only subject follows.
        await put(viewer, eve, val)
        await network.processAll()
        await expect(viewerActivitySub(viewer, eve)).resolves.toBeUndefined()

        // 'followers' declaration and viewer follows.
        await put(viewer, fred, val)
        await network.processAll()
        await expect(viewerActivitySub(viewer, carol)).resolves.toStrictEqual(
          val,
        )

        // 'followers' declaration but viewer does not follow.
        await expect(viewerActivitySub(viewer, greg)).resolves.toBeUndefined()

        // no declaration
        await expect(viewerActivitySub(viewer, han)).resolves.toBeUndefined()
      })
    })
  })
})

const clearPrivateData = async (db: Database) => {
  await db.db.deleteFrom('private_data').execute()
}

const clearActivitySubscription = async (db: Database) => {
  await db.db.deleteFrom('activity_subscription').execute()
}

const createTag = async (
  db: Database,
  opts: {
    uri: string
    val: string
  },
) => {
  await db.db
    .updateTable('record')
    .set({
      tags: JSON.stringify([opts.val]),
    })
    .where('uri', '=', opts.uri)
    .returningAll()
    .execute()
}
