import { sql } from 'kysely'
import { describe, expect } from 'vitest'
import { ComAtprotoModerationDefs, ids } from '@atproto/api'
import { ADMIN_PASSWORD } from '@atproto/dev-env'
import { toDatetimeString } from '@atproto/lex'
import { createInboxNotification } from '../src/inbox/notifications.js'
import { putNotificationPreferences } from '../src/inbox/preferences.js'
import {
  ackPushNotifications,
  claimPushNotifications,
} from '../src/inbox/push-outbox.js'
import { com, tools } from '../src/lexicons/index.js'
import { usersTest } from './_fixtures.js'
import { reportForEvent, resetInbox } from './_inbox.js'

const it = usersTest
  .extend(
    'networkOptions',
    { scope: 'file' },
    {
      ozone: { inboxPushEnabled: true },
    },
  )
  .extend('inbox', { scope: 'file' }, async ({ sc }) => {
    function notification(sourceKey: string) {
      return {
        recipientDid: sc.dids.bob,
        reason: 'standingChanged' as const,
        target: tools.ozone.inbox.defs.standingRef.$build({
          standing: 'warning',
        }),
        sourceKey,
        createdAt: toDatetimeString(new Date()),
      }
    }

    return { notification }
  })

describe('inbox push outbox', () => {
  it.beforeEach(async ({ network }) => resetInbox(network.ozone.ctx.db))

  it('enqueues pushes from real report and moderation actions', async ({
    network,
    sc,
  }) => {
    const subject = {
      $type: 'com.atproto.admin.defs#repoRef' as const,
      did: sc.dids.alice,
    }
    const event = await sc.createReport({
      reasonType: ComAtprotoModerationDefs.REASONSPAM,
      subject,
      reportedBy: sc.dids.bob,
    })
    await network.processAll()
    const report = await reportForEvent(network.ozone.getModClient(), event.id)
    await network.ozone.getAgent().tools.ozone.report.createActivity(
      {
        reportId: report.id,
        activity: { $type: 'tools.ozone.report.defs#closeActivity' },
        internalNote: 'private moderator note',
      },
      {
        headers: await network.ozone.modHeaders(
          'tools.ozone.report.createActivity',
        ),
      },
    )
    await network.ozone.getModClient().emitEvent({
      event: {
        $type: 'tools.ozone.moderation.defs#modEventLabel',
        createLabelVals: ['spam'],
        negateLabelVals: [],
      },
      subject,
    })
    const { notifications } = await claimPushNotifications(
      network.ozone.ctx.db,
      10,
    )
    expect(notifications).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          recipientDid: sc.dids.bob,
          reason: 'reportResolved',
          category: 'reports',
          target: expect.objectContaining({ reportId: report.id }),
        }),
        expect.objectContaining({
          recipientDid: sc.dids.alice,
          reason: 'actionTaken',
          category: 'labels',
        }),
      ]),
    )
    expect(JSON.stringify(notifications)).not.toContain(
      'private moderator note',
    )
  })

  it('returns suspension duration only for the matching account action', async ({
    network,
    sc,
    inbox: { notification },
  }) => {
    const { did } = await sc.createAccount('pushduration', {
      handle: 'pushduration.test',
      email: 'pushduration@example.com',
      password: 'password',
    })
    const subject = com.atproto.admin.defs.repoRef.$build({ did })
    const event = await network.ozone.getModClient().emitEvent({
      event: tools.ozone.moderation.defs.modEventTakedown.$build({
        durationInHours: 72,
        comment: 'private suspension note',
      }),
      subject,
    })
    for (const actionId of [event.id, 2_147_483_648]) {
      await createInboxNotification(
        network.ozone.ctx.db,
        {
          recipientDid: sc.dids.bob,
          reason: 'actionTaken',
          target: tools.ozone.inbox.defs.subjectRef.$build({
            subject: com.atproto.admin.defs.repoRef.$build({
              did: sc.dids.bob,
            }),
            actionType: 'accountSuspended',
            actionId,
          }),
          sourceKey: `test:duration:${actionId}`,
        },
        undefined,
        true,
      )
    }
    await createInboxNotification(
      network.ozone.ctx.db,
      notification('test:unrelated-standing'),
      undefined,
      true,
    )

    const lxm = tools.ozone.inbox.claimPushNotifications.$lxm
    const response = await fetch(`${network.ozone.url}/xrpc/${lxm}`, {
      method: 'POST',
      headers: {
        ...(await network.ozone.modHeaders(lxm, 'moderator')),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ limit: 50 }),
    })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { notifications: unknown[] }
    const notifications = body.notifications.map((item) =>
      tools.ozone.inbox.claimPushNotifications.item.$parse(item),
    )
    expect(notifications).toContainEqual(
      expect.objectContaining({
        recipientDid: did,
        reason: 'actionTaken',
        suspensionDurationHours: 72,
        target: expect.objectContaining({ actionId: event.id }),
      }),
    )
    const unrelated = notifications.filter(
      (item) => item.recipientDid === sc.dids.bob,
    )
    expect(unrelated).toHaveLength(3)
    expect(
      unrelated.every((item) => item.suspensionDurationHours === undefined),
    ).toBe(true)
    expect(JSON.stringify(notifications)).not.toContain(
      'private suspension note',
    )
  })

  it('enqueues report pushes when a moderation event actions multiple reports', async ({
    network,
    sc,
  }) => {
    const subject = com.atproto.admin.defs.repoRef.$build({
      did: sc.dids.alice,
    })
    const events = await Promise.all(
      ['one', 'two'].map((reason) =>
        sc.createReport({
          reasonType: ComAtprotoModerationDefs.REASONSPAM,
          reason,
          subject,
          reportedBy: sc.dids.bob,
        }),
      ),
    )
    await network.processAll()
    const mod = network.ozone.getModClient()
    const reports = await Promise.all(
      events.map((event) => reportForEvent(mod, event.id)),
    )
    await mod.emitEvent({
      event: tools.ozone.moderation.defs.modEventAcknowledge.$build({}),
      subject,
      reportAction: { ids: reports.map((report) => report.id) },
    })

    const { notifications } = await claimPushNotifications(
      network.ozone.ctx.db,
      10,
    )
    expect(notifications).toHaveLength(2)
    expect(notifications).toEqual(
      expect.arrayContaining(
        reports.map((report) =>
          expect.objectContaining({
            recipientDid: sc.dids.bob,
            reason: 'reportResolved',
            category: 'reports',
            target: expect.objectContaining({ reportId: report.id }),
          }),
        ),
      ),
    )
  })

  it('enqueues report pushes for an account action cascade', async ({
    network,
    sc,
  }) => {
    const post = await sc.post(sc.dids.alice, 'Cascade report target')
    const subject = com.atproto.repo.strongRef.$build({
      uri: post.ref.uriStr,
      cid: post.ref.cidStr,
    })
    const event = await sc.createReport({
      reasonType: ComAtprotoModerationDefs.REASONSPAM,
      subject,
      reportedBy: sc.dids.bob,
    })
    await network.processAll()
    const mod = network.ozone.getModClient()
    const report = await reportForEvent(mod, event.id, subject.uri)
    await mod.emitEvent({
      event: tools.ozone.moderation.defs.modEventAcknowledge.$build({
        acknowledgeAccountSubjects: true,
      }),
      subject: com.atproto.admin.defs.repoRef.$build({ did: sc.dids.alice }),
    })

    const closed = await reportForEvent(mod, event.id, subject.uri)
    expect(closed.status).toBe('closed')
    const { notifications } = await claimPushNotifications(
      network.ozone.ctx.db,
      10,
    )
    expect(notifications).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          recipientDid: sc.dids.bob,
          reason: 'reportResolved',
          category: 'reports',
          target: expect.objectContaining({ reportId: report.id }),
        }),
      ]),
    )
  })

  it('enqueues report pushes for a scheduled account action cascade', async ({
    network,
    sc,
  }) => {
    const { did } = await sc.createAccount('pushcascade', {
      handle: 'pushcascade.test',
      email: 'pushcascade@example.com',
      password: 'password',
    })
    const post = await sc.post(did, 'Scheduled cascade report target')
    const subject = com.atproto.repo.strongRef.$build({
      uri: post.ref.uriStr,
      cid: post.ref.cidStr,
    })
    const event = await sc.createReport({
      reasonType: ComAtprotoModerationDefs.REASONSPAM,
      subject,
      reportedBy: sc.dids.bob,
    })
    await network.processAll()
    const report = await reportForEvent(
      network.ozone.getModClient(),
      event.id,
      subject.uri,
    )
    await network.ozone.getAgent().tools.ozone.moderation.scheduleAction(
      {
        action: {
          $type: 'tools.ozone.moderation.scheduleAction#takedown',
          acknowledgeAccountSubjects: true,
        },
        subjects: [did],
        createdBy: network.ozone.moderatorAccnt.did,
        scheduling: { executeAt: new Date(Date.now() - 1000).toISOString() },
      },
      {
        headers: await network.ozone.modHeaders(
          ids.ToolsOzoneModerationScheduleAction,
          'admin',
        ),
      },
    )
    await network.ozone.daemon.ctx.scheduledActionProcessor.findAndExecuteScheduledActions()
    expect(
      (
        await reportForEvent(
          network.ozone.getModClient(),
          event.id,
          subject.uri,
        )
      ).status,
    ).toBe('closed')

    const { notifications } = await claimPushNotifications(
      network.ozone.ctx.db,
      10,
    )
    expect(notifications).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          recipientDid: sc.dids.bob,
          reason: 'reportResolved',
          category: 'reports',
          target: expect.objectContaining({ reportId: report.id }),
        }),
      ]),
    )
  })

  it('enqueues a report push only after the scheduled takedown executes', async ({
    network,
    sc,
  }) => {
    const { did } = await sc.createAccount('pushscheduled', {
      handle: 'pushscheduled.test',
      email: 'pushscheduled@example.com',
      password: 'password',
    })
    const mod = network.ozone.getModClient()
    const event = await sc.createReport({
      reasonType: ComAtprotoModerationDefs.REASONSPAM,
      subject: com.atproto.admin.defs.repoRef.$build({ did }),
      reportedBy: sc.dids.bob,
    })
    const report = await reportForEvent(mod, event.id)
    const { data } = await mod.agent.tools.ozone.moderation.scheduleAction(
      {
        action: tools.ozone.moderation.scheduleAction.takedown.$build({}),
        subjects: [did],
        createdBy: network.ozone.moderatorAccnt.did,
        scheduling: { executeAt: new Date(Date.now() + 3600000).toISOString() },
        reportAction: { ids: [report.id] },
      },
      {
        headers: await network.ozone.modHeaders(
          ids.ToolsOzoneModerationScheduleAction,
        ),
      },
    )
    expect(data.succeeded).toEqual([did])
    expect((await reportForEvent(mod, event.id)).status).toBe('closed')
    const db = network.ozone.ctx.db
    const before = await claimPushNotifications(db, 10)
    expect(before.notifications.map(({ reason }) => reason)).not.toContain(
      'reportResolved',
    )
    const { data: scheduled } =
      await mod.agent.tools.ozone.moderation.listScheduledActions(
        { subjects: [did], statuses: ['pending'] },
        {
          headers: await network.ozone.modHeaders(
            ids.ToolsOzoneModerationListScheduledActions,
          ),
        },
      )
    const processor = network.ozone.daemon.ctx.scheduledActionProcessor
    await processor.executeScheduledAction(scheduled.actions[0].id)
    await processor.executeScheduledAction(scheduled.actions[0].id)

    const { notifications } = await claimPushNotifications(db, 10)
    expect(
      notifications.filter(({ reason }) => reason === 'reportResolved'),
    ).toMatchObject([
      {
        recipientDid: sc.dids.bob,
        category: 'reports',
        target: { reportId: report.id },
      },
    ])
  })

  it('enqueues once for newly inserted notifications and respects preferences', async ({
    network,
    sc,
    inbox: { notification },
  }) => {
    const db = network.ozone.ctx.db
    const input = notification('test:one')
    await createInboxNotification(db, input, undefined, true)
    await createInboxNotification(db, input, undefined, true)
    await putNotificationPreferences(db, sc.dids.bob, { account: false })
    await createInboxNotification(
      db,
      notification('test:disabled'),
      undefined,
      true,
    )
    expect(
      await db.db.selectFrom('inbox_notification').selectAll().execute(),
    ).toHaveLength(2)
    expect(
      await db.db.selectFrom('inbox_push_outbox').selectAll().execute(),
    ).toHaveLength(1)
    expect(await claimPushNotifications(db, 10)).toEqual({
      notifications: [],
      processed: 1,
      expired: 0,
      suppressed: 1,
    })
    expect(
      (await db.db.selectFrom('inbox_push_outbox').selectAll().execute())[0]
        .state,
    ).toBe('suppressed')
  })

  it('uses the correct preference for each produced reason and preserves history', async ({
    network,
    sc,
  }) => {
    const db = network.ozone.ctx.db
    const subject = com.atproto.admin.defs.repoRef.$build({ did: sc.dids.bob })
    const cases = [
      {
        reason: 'reportResolved',
        target: tools.ozone.inbox.defs.reportRef.$build({ reportId: 1 }),
        category: 'reports',
      },
      {
        reason: 'reportReopened',
        target: tools.ozone.inbox.defs.reportRef.$build({ reportId: 1 }),
        category: 'reports',
      },
      {
        reason: 'actionTaken',
        target: tools.ozone.inbox.defs.subjectRef.$build({
          subject,
          actionType: 'labelApplied',
        }),
        category: 'labels',
      },
      {
        reason: 'actionReversed',
        target: tools.ozone.inbox.defs.subjectRef.$build({
          subject,
          actionType: 'labelRemoved',
        }),
        category: 'labels',
      },
      {
        reason: 'actionTaken',
        target: tools.ozone.inbox.defs.subjectRef.$build({
          subject,
          actionType: 'takedown',
        }),
        category: 'account',
      },
      {
        reason: 'appealResolved',
        target: tools.ozone.inbox.defs.subjectRef.$build({ subject }),
        category: 'account',
      },
      {
        reason: 'standingChanged',
        target: tools.ozone.inbox.defs.standingRef.$build({
          standing: 'warning',
        }),
        category: 'account',
      },
    ] as const
    await putNotificationPreferences(db, sc.dids.bob, {
      reports: false,
      labels: false,
      account: true,
    })
    for (const [index, item] of cases.entries()) {
      await createInboxNotification(
        db,
        {
          recipientDid: sc.dids.bob,
          reason: item.reason,
          target: item.target,
          sourceKey: `test:category:${index}`,
        },
        undefined,
        true,
      )
    }
    expect(
      await db.db.selectFrom('inbox_notification').selectAll().execute(),
    ).toHaveLength(cases.length)
    const { notifications: claimed } = await claimPushNotifications(db, 10)
    expect(claimed.map((item) => item.category)).toEqual([
      'account',
      'account',
      'account',
    ])
    expect(claimed.map((item) => item.reason)).toEqual([
      'actionTaken',
      'appealResolved',
      'standingChanged',
    ])
  })

  it('fences concurrent claims and safely retries acknowledgement', async ({
    network,
    inbox: { notification },
  }) => {
    const db = network.ozone.ctx.db
    await createInboxNotification(
      db,
      notification('test:claim'),
      undefined,
      true,
    )
    const [first, second] = await Promise.all([
      claimPushNotifications(db, 10),
      claimPushNotifications(db, 10),
    ])
    const claimed = [...first.notifications, ...second.notifications]
    expect(claimed).toHaveLength(1)
    const item = claimed[0]
    expect(
      await ackPushNotifications(db, [{ id: item.id, leaseToken: 'wrong' }]),
    ).toEqual([])
    await db.db
      .updateTable('inbox_push_outbox')
      .set({ leaseUntil: new Date(0) })
      .where('notificationId', '=', item.id)
      .execute()
    const {
      notifications: [retry],
    } = await claimPushNotifications(db, 10)
    expect(retry.id).toBe(item.id)
    expect(retry.leaseToken).not.toBe(item.leaseToken)
    expect(
      await ackPushNotifications(db, [
        { id: item.id, leaseToken: item.leaseToken },
      ]),
    ).toEqual([])
    expect(
      await ackPushNotifications(db, [
        { id: retry.id, leaseToken: retry.leaseToken },
      ]),
    ).toEqual([item.id])
    expect(
      await ackPushNotifications(db, [
        { id: retry.id, leaseToken: retry.leaseToken },
      ]),
    ).toEqual([item.id])
  })

  it('rejects an acknowledgement whose lease expires while waiting for its row lock', async ({
    network,
    inbox: { notification },
  }) => {
    const db = network.ozone.ctx.db
    await createInboxNotification(
      db,
      notification('test:ack-wait'),
      undefined,
      true,
    )
    const {
      notifications: [item],
    } = await claimPushNotifications(db, 1)
    await db.db
      .updateTable('inbox_push_outbox')
      .set({ leaseUntil: new Date(Date.now() + 300) })
      .where('notificationId', '=', item.id)
      .execute()
    let release!: () => void
    let locked!: () => void
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const ready = new Promise<void>((resolve) => {
      locked = resolve
    })
    const locker = db.transaction(async (txn) => {
      await txn.db
        .selectFrom('inbox_push_outbox')
        .select('notificationId')
        .where('notificationId', '=', item.id)
        .forUpdate()
        .execute()
      locked()
      await hold
    })
    await ready
    try {
      const ack = ackPushNotifications(db, [
        { id: item.id, leaseToken: item.leaseToken },
      ])
      await new Promise((resolve) => setTimeout(resolve, 500))
      release()
      expect(await ack).toEqual([])
    } finally {
      release()
      await locker
    }
  })

  it('skips locked retention rows while claiming new work', async ({
    network,
    inbox: { notification },
  }) => {
    const db = network.ozone.ctx.db
    await createInboxNotification(
      db,
      notification('test:finished'),
      undefined,
      true,
    )
    const {
      notifications: [item],
    } = await claimPushNotifications(db, 1)
    await ackPushNotifications(db, [
      { id: item.id, leaseToken: item.leaseToken },
    ])
    await db.db
      .updateTable('inbox_push_outbox')
      .set({ finishedAt: new Date(Date.now() - 8 * 24 * 60 * 60_000) })
      .where('notificationId', '=', item.id)
      .execute()
    await createInboxNotification(
      db,
      notification('test:pending'),
      undefined,
      true,
    )
    let release!: () => void
    let locked!: () => void
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const ready = new Promise<void>((resolve) => {
      locked = resolve
    })
    const locker = db.transaction(async (txn) => {
      await txn.db
        .selectFrom('inbox_push_outbox')
        .select('notificationId')
        .where('notificationId', '=', item.id)
        .forUpdate()
        .execute()
      locked()
      await hold
    })
    await ready
    try {
      const claim = claimPushNotifications(db, 1)
      const beforeRelease = await Promise.race([
        claim.then(() => true),
        new Promise<boolean>((resolve) =>
          setTimeout(() => resolve(false), 500),
        ),
      ])
      release()
      expect(beforeRelease).toBe(true)
      expect((await claim).notifications).toHaveLength(1)
    } finally {
      release()
      await locker
    }
  })

  it('expires stale work without changing inbox history', async ({
    network,
    inbox: { notification },
  }) => {
    const db = network.ozone.ctx.db
    await createInboxNotification(
      db,
      {
        ...notification('test:expired'),
        createdAt: toDatetimeString(new Date(Date.now() - 61 * 60_000)),
      },
      undefined,
      true,
    )
    expect(await claimPushNotifications(db, 10)).toEqual({
      notifications: [],
      processed: 1,
      expired: 1,
      suppressed: 0,
    })
    expect(
      (await db.db.selectFrom('inbox_push_outbox').selectAll().execute())[0]
        .state,
    ).toBe('expired')
    expect(
      await db.db.selectFrom('inbox_notification').selectAll().execute(),
    ).toHaveLength(1)
  })

  it('reports a full expired batch so the consumer can immediately reach newer work', async ({
    network,
    inbox: { notification },
  }) => {
    const db = network.ozone.ctx.db
    await createInboxNotification(
      db,
      {
        ...notification('test:old'),
        createdAt: toDatetimeString(new Date(Date.now() - 61 * 60_000)),
      },
      undefined,
      true,
    )
    await createInboxNotification(db, notification('test:new'), undefined, true)
    expect(await claimPushNotifications(db, 1)).toEqual({
      notifications: [],
      processed: 1,
      expired: 1,
      suppressed: 0,
    })
    const next = await claimPushNotifications(db, 1)
    expect(next.processed).toBe(1)
    expect(next.notifications).toHaveLength(1)
  })

  it('retains inbox history when an outbox insert fails', async ({
    network,
    inbox: { notification },
  }) => {
    const db = network.ozone.ctx.db
    await sql`create function fail_inbox_push() returns trigger language plpgsql as $$ begin raise exception 'push test failure'; end $$`.execute(
      db.db,
    )
    await sql`create trigger fail_inbox_push before insert on inbox_push_outbox for each statement execute function fail_inbox_push()`.execute(
      db.db,
    )
    try {
      await createInboxNotification(
        db,
        notification('test:failure'),
        undefined,
        true,
      )
      expect(
        await db.db.selectFrom('inbox_notification').selectAll().execute(),
      ).toHaveLength(1)
      expect(
        await db.db.selectFrom('inbox_push_outbox').selectAll().execute(),
      ).toHaveLength(0)
    } finally {
      await sql`drop trigger fail_inbox_push on inbox_push_outbox`.execute(
        db.db,
      )
      await sql`drop function fail_inbox_push()`.execute(db.db)
    }
  })

  it('bounds outbox lock waits and restores the source transaction setting', async ({
    network,
    inbox: { notification },
  }) => {
    const db = network.ozone.ctx.db
    let release!: () => void
    let locked!: () => void
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const ready = new Promise<void>((resolve) => {
      locked = resolve
    })
    const locker = db.transaction(async (txn) => {
      await sql`lock table inbox_push_outbox in access exclusive mode`.execute(
        txn.db,
      )
      locked()
      await hold
    })
    await ready
    try {
      await db.transaction(async (txn) => {
        await sql`set local lock_timeout = '100ms'`.execute(txn.db)
        await createInboxNotification(
          txn,
          notification('test:locked'),
          undefined,
          true,
        )
        const setting = await sql<{
          value: string
        }>`select current_setting('lock_timeout') as value`.execute(txn.db)
        expect(setting.rows[0].value).toBe('100ms')
      })
      expect(
        await db.db.selectFrom('inbox_notification').selectAll().execute(),
      ).toHaveLength(1)
    } finally {
      release()
      await locker
    }
    expect(
      await db.db.selectFrom('inbox_push_outbox').selectAll().execute(),
    ).toHaveLength(0)
  })

  it('restricts cross-account push endpoints to moderators and admins', async ({
    network,
    sc,
    inbox: { notification },
  }) => {
    const basic = (user: string, password: string) =>
      `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`
    await createInboxNotification(
      network.ozone.ctx.db,
      notification('test:auth'),
      undefined,
      true,
    )
    const call = async (lxm: string, params: string, body?: object) => {
      const request = (credential?: string) =>
        fetch(`${network.ozone.url}/xrpc/${lxm}${params}`, {
          method: body ? 'POST' : 'GET',
          headers: {
            ...(body && { 'content-type': 'application/json' }),
            ...(credential && { authorization: credential }),
          },
          ...(body && { body: JSON.stringify(body) }),
        })
      const triage = await network.ozone.modHeaders(lxm, 'triage')
      for (const credential of [
        undefined,
        'Bearer invalid',
        basic('admin', 'wrong'),
        basic('moderator', ADMIN_PASSWORD),
        triage.authorization,
      ]) {
        expect((await request(credential)).status).toBe(401)
      }
      const moderator = await network.ozone.modHeaders(lxm, 'moderator')
      const response = await request(moderator.authorization)
      expect(response.status).toBe(200)
      const admin = await network.ozone.modHeaders(lxm, 'admin')
      expect((await request(admin.authorization)).status).toBe(200)
      expect((await request(basic('admin', ADMIN_PASSWORD))).status).toBe(200)
      return response.json()
    }
    const claimed = await call(
      tools.ozone.inbox.claimPushNotifications.$lxm,
      '',
      { limit: 10 },
    )
    expect(claimed.notifications).toHaveLength(1)
    const item = claimed.notifications[0]
    const acknowledged = await call(
      tools.ozone.inbox.ackPushNotifications.$lxm,
      '',
      { items: [{ id: item.id, leaseToken: item.leaseToken }] },
    )
    expect(acknowledged.acknowledged).toEqual([item.id])
    const preference = await call(
      tools.ozone.inbox.getPushPreference.$lxm,
      `?recipientDid=${encodeURIComponent(sc.dids.bob)}&category=account`,
    )
    expect(preference.enabled).toBe(true)
  })
})
