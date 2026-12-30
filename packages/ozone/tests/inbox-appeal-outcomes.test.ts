import { type CompiledQuery, sql } from 'kysely'
import { describe, expect, vi } from 'vitest'
import { putNotificationPreferences } from '../src/inbox/preferences.js'
import { claimPushNotifications } from '../src/inbox/push-outbox.js'
import { com, tools } from '../src/lexicons/index.js'
import { usersTest } from './_fixtures.js'
import { inboxHeaders, resetInbox } from './_inbox.js'

const it = usersTest
  .extend(
    'networkOptions',
    { scope: 'file' },
    {
      ozone: { inboxPushEnabled: true },
    },
  )
  .extend('appeals', { scope: 'file' }, async ({ network, sc }) => {
    const mod = network.ozone.getModClient()

    async function startAppeal(
      kind: 'label' | 'takedown' = 'label',
      scope: 'record' | 'account' = 'record',
    ) {
      const post =
        scope === 'record'
          ? await sc.post(sc.dids.alice, 'Appeal outcome')
          : null
      const subject = post
        ? com.atproto.repo.strongRef.$build({
            uri: post.ref.uriStr,
            cid: post.ref.cidStr,
          })
        : com.atproto.admin.defs.repoRef.$build({ did: sc.dids.alice })
      await network.processAll()
      const action = await mod.emitEvent({
        subject,
        event:
          kind === 'label'
            ? {
                $type: tools.ozone.moderation.defs.modEventLabel.$type,
                createLabelVals: ['spam'],
                negateLabelVals: [],
              }
            : {
                $type: tools.ozone.moderation.defs.modEventTakedown.$type,
                ...(scope === 'account' && { durationInHours: 72 }),
              },
      })
      const { data: pending } =
        await sc.agent.tools.ozone.inbox.appealActionedSubject(
          {
            subject,
            action: {
              $type: tools.ozone.inbox.appealActionedSubject.actionRef.$type,
              id: action.id,
            },
            reason: 'PRIVATE APPEAL TEXT',
          },
          { headers: inboxHeaders(network, sc, sc.dids.alice) },
        )
      expect(pending.appeal?.state).toBe('pending')
      expect(pending.appeal).not.toHaveProperty('outcome')
      expect(pending.appeal?.appealedAction).toBe(kind)
      const subjectId = post?.ref.uriStr ?? sc.dids.alice
      const reports = (
        await Promise.all(
          ['open', 'queued', 'assigned', 'escalated'].map((status) =>
            mod.queryReports({
              subject: subjectId,
              status,
              reportTypes: [tools.ozone.report.defs.ReasonAppeal],
            }),
          ),
        )
      )
        .flatMap((page) => page.reports)
        .sort((a, b) => b.id - a.id)
      if (!reports[0]) throw new Error('Appeal report not found')
      expect(reports[0].actionEventIds).toEqual([action.id])
      return { subject, subjectId, reportId: reports[0].id, action }
    }

    function matchesSubject(subject: unknown, subjectId: string) {
      if (com.atproto.repo.strongRef.$matches(subject))
        return subject.uri === subjectId
      if (com.atproto.admin.defs.repoRef.$matches(subject))
        return subject.did === subjectId
      return false
    }

    async function detail(subjectId: string) {
      return (
        await sc.agent.tools.ozone.inbox.getActionedSubject(
          { subject: subjectId },
          { headers: inboxHeaders(network, sc, sc.dids.alice) },
        )
      ).data
    }

    async function resolutionNotifications(subjectId: string) {
      const { data } = await sc.agent.tools.ozone.inbox.listNotifications(
        { reasons: ['appealResolved'] },
        { headers: inboxHeaders(network, sc, sc.dids.alice) },
      )
      return data.notifications.filter(
        (notification) =>
          tools.ozone.inbox.defs.subjectRef.$matches(notification.target) &&
          matchesSubject(notification.target.subject, subjectId),
      )
    }

    async function assertOutcome(
      subjectId: string,
      outcome: 'approved' | 'denied',
      hasNotification = true,
    ) {
      const view = await detail(subjectId)
      expect(view.appeal).toMatchObject({
        state: 'resolved',
        outcome,
        resolvedAt: expect.any(String),
      })
      const { data } = await sc.agent.tools.ozone.inbox.listActionedSubjects(
        { filter: 'resolved', limit: 100 },
        { headers: inboxHeaders(network, sc, sc.dids.alice) },
      )
      expect(
        data.subjects.find((view) => matchesSubject(view.subject, subjectId))
          ?.appeal,
      ).toEqual(view.appeal)
      const notifications = await resolutionNotifications(subjectId)
      if (hasNotification)
        expect(notifications[0]?.target).toMatchObject({
          appealOutcome: outcome,
        })
      expect(JSON.stringify({ view, notifications })).not.toMatch(/PRIVATE/)
      return notifications[0]
    }

    async function activity(
      reportId: number,
      type: 'closeActivity' | 'reopenActivity',
    ) {
      return network.ozone.getAgent().tools.ozone.report.createActivity(
        {
          reportId,
          activity: {
            $type:
              type === 'closeActivity'
                ? tools.ozone.report.defs.closeActivity.$type
                : tools.ozone.report.defs.reopenActivity.$type,
          },
          internalNote: 'PRIVATE MODERATOR NOTE',
          publicNote: 'PRIVATE PUBLIC NOTE',
        },
        {
          headers: await network.ozone.modHeaders(
            tools.ozone.report.createActivity.$lxm,
          ),
        },
      )
    }

    return {
      startAppeal,
      detail,
      resolutionNotifications,
      assertOutcome,
      activity,
    }
  })

describe('viewer appeal outcomes', () => {
  it.for([
    ['label', 'record'],
    ['label', 'account'],
    ['takedown', 'account'],
  ] as const)(
    'exposes denial for a %s %s appeal closed as no-action',
    async (
      [kind, scope],
      { network, appeals: { startAppeal, assertOutcome, activity, detail } },
    ) => {
      const mod = network.ozone.getModClient()
      const appeal = await startAppeal(kind, scope)
      await mod.emitEvent({
        subject: appeal.subject,
        event: {
          $type: tools.ozone.moderation.defs.modEventResolveAppeal.$type,
        },
      })
      await activity(appeal.reportId, 'closeActivity')
      await assertOutcome(appeal.subjectId, 'denied')
      expect((await detail(appeal.subjectId)).appeal).toMatchObject({
        appealedAction: kind,
      })
      expect((await detail(appeal.subjectId)).appeal).not.toHaveProperty(
        'resolutionAction',
      )
      if (kind === 'takedown') {
        await mod.emitEvent({
          subject: appeal.subject,
          event: tools.ozone.moderation.defs.modEventReverseTakedown.$build({}),
        })
        await network.processAll()
      }
    },
  )

  it.for([
    ['label', true, false],
    ['label', false, false],
    ['takedown', true, false],
    ['takedown', false, false],
    ['label', true, true],
  ] as const)(
    'coalesces %s appeal pushes and unread counts (preference %s, separate closure %s)',
    async (
      [kind, actionPushEnabled, separate],
      { network, sc, appeals: { startAppeal, assertOutcome } },
    ) => {
      const mod = network.ozone.getModClient()
      const appeal = await startAppeal(
        kind,
        kind === 'label' ? 'record' : 'account',
      )
      await resetInbox(network.ozone.ctx.db)
      if (!actionPushEnabled) {
        await putNotificationPreferences(network.ozone.ctx.db, sc.dids.alice, {
          labels: kind !== 'label',
          account: kind !== 'takedown',
        })
      }
      const reversed = await mod.emitEvent({
        subject: appeal.subject,
        event:
          kind === 'label'
            ? tools.ozone.moderation.defs.modEventLabel.$build({
                createLabelVals: [],
                negateLabelVals: ['spam'],
              })
            : tools.ozone.moderation.defs.modEventReverseTakedown.$build({}),
        ...(!separate && { reportAction: { ids: [appeal.reportId] } }),
      })
      if (separate) {
        await network.ozone.getAgent().tools.ozone.report.closeReports(
          { subject: appeal.subjectId, actionEventId: reversed.id },
          {
            headers: await network.ozone.modHeaders(
              tools.ozone.report.closeReports.$lxm,
            ),
          },
        )
      }
      const { notifications: pushes } = await claimPushNotifications(
        network.ozone.ctx.db,
        50,
      )
      const reasons = pushes
        .filter((n) => n.recipientDid === sc.dids.alice)
        .map((n) => n.reason)
      expect(
        reasons.filter((reason) => reason === 'actionReversed'),
      ).toHaveLength(actionPushEnabled ? 1 : 0)
      expect(
        reasons.filter((reason) => reason === 'appealResolved'),
      ).toHaveLength(separate ? 1 : 0)
      if (kind === 'takedown') {
        expect(
          reasons.filter((reason) => reason === 'standingChanged'),
        ).toHaveLength(actionPushEnabled ? 1 : 0)
      }
      const options = { headers: inboxHeaders(network, sc, sc.dids.alice) }
      const [history, unread, count, appealOnly] = await Promise.all([
        sc.agent.tools.ozone.inbox.listNotifications(
          { section: 'subjects' },
          options,
        ),
        sc.agent.tools.ozone.inbox.listNotifications(
          { section: 'subjects', unreadOnly: true },
          options,
        ),
        sc.agent.tools.ozone.inbox.getUnreadCount(
          { section: 'subjects' },
          options,
        ),
        sc.agent.tools.ozone.inbox.listNotifications(
          {
            section: 'subjects',
            unreadOnly: true,
            reasons: ['appealResolved'],
          },
          options,
        ),
      ])
      const expectedReasons = separate
        ? ['actionReversed', 'appealResolved']
        : ['actionReversed']
      expect(history.data.notifications.map((n) => n.reason).sort()).toEqual(
        expectedReasons,
      )
      expect(unread.data.notifications.map((n) => n.reason).sort()).toEqual(
        expectedReasons,
      )
      expect(count.data.unreadCounts.total).toBe(expectedReasons.length)
      expect(appealOnly.data.notifications.map((n) => n.reason)).toEqual(
        separate ? ['appealResolved'] : [],
      )
      await assertOutcome(appeal.subjectId, 'approved', separate)
      if (kind === 'takedown') {
        const total = await sc.agent.tools.ozone.inbox.getUnreadCount(
          {},
          options,
        )
        expect(total.data.unreadCounts).toMatchObject({
          subjects: 1,
          accountStatus: 1,
          total: 2,
        })
      }
    },
  )

  it('coalesces linked notifications when push delivery is disabled', async ({
    network,
    sc,
    appeals: { startAppeal, assertOutcome },
  }) => {
    const mod = network.ozone.getModClient()
    const appeal = await startAppeal()
    await resetInbox(network.ozone.ctx.db)
    network.ozone.ctx.cfg.inbox.pushEnabled = false
    try {
      await mod.emitEvent({
        subject: appeal.subject,
        event: tools.ozone.moderation.defs.modEventLabel.$build({
          createLabelVals: [],
          negateLabelVals: ['spam'],
        }),
        reportAction: { ids: [appeal.reportId] },
      })
      const options = { headers: inboxHeaders(network, sc, sc.dids.alice) }
      const history = await sc.agent.tools.ozone.inbox.listNotifications(
        { section: 'subjects' },
        options,
      )
      expect(history.data.notifications.map((n) => n.reason)).toEqual([
        'actionReversed',
      ])
      expect(
        (await claimPushNotifications(network.ozone.ctx.db, 50)).notifications,
      ).toEqual([])
      await assertOutcome(appeal.subjectId, 'approved', false)
    } finally {
      network.ozone.ctx.cfg.inbox.pushEnabled = true
    }
  })

  it('keeps the appeal notification when the reversal cannot be created', async ({
    network,
    sc,
    appeals: { startAppeal, assertOutcome },
  }) => {
    const mod = network.ozone.getModClient()
    const appeal = await startAppeal()
    const db = network.ozone.ctx.db
    await resetInbox(db)
    await sql`create function fail_reversal_notification() returns trigger language plpgsql as $$ begin
      if new.reason = 'actionReversed' then
        raise exception 'reversal notification test failure';
      end if;
      return new;
    end $$`.execute(db.db)
    await sql`create trigger fail_reversal_notification before insert on inbox_notification for each row execute function fail_reversal_notification()`.execute(
      db.db,
    )
    try {
      await mod.emitEvent({
        subject: appeal.subject,
        event: tools.ozone.moderation.defs.modEventLabel.$build({
          createLabelVals: [],
          negateLabelVals: ['spam'],
        }),
        reportAction: { ids: [appeal.reportId] },
      })
      const pushes = await claimPushNotifications(db, 50)
      expect(
        pushes.notifications
          .filter((n) => n.recipientDid === sc.dids.alice)
          .map((n) => n.reason),
      ).toEqual(['appealResolved'])
      await assertOutcome(appeal.subjectId, 'approved')
    } finally {
      await sql`drop trigger fail_reversal_notification on inbox_notification`.execute(
        db.db,
      )
      await sql`drop function fail_reversal_notification()`.execute(db.db)
    }
  })

  it('exposes denial for appeals closed in bulk', async ({
    network,
    appeals: { startAppeal, assertOutcome },
  }) => {
    const appeal = await startAppeal()
    await network.ozone.getAgent().tools.ozone.report.closeReports(
      {
        subject: appeal.subjectId,
        reportTypes: [tools.ozone.report.defs.ReasonAppeal],
        internalNote: 'PRIVATE BULK NOTE',
      },
      {
        headers: await network.ozone.modHeaders(
          tools.ozone.report.closeReports.$lxm,
        ),
      },
    )
    await assertOutcome(appeal.subjectId, 'denied')
  })

  it.for(['emitEvent', 'closeReports', 'accountCascade'] as const)(
    'does not infer a record appeal outcome from an account event via %s',
    async (
      method,
      {
        network,
        sc,
        appeals: { startAppeal, detail, resolutionNotifications },
      },
    ) => {
      const mod = network.ozone.getModClient()
      const appeal = await startAppeal()
      const accountEvent = await mod.emitEvent({
        subject: com.atproto.admin.defs.repoRef.$build({ did: sc.dids.alice }),
        event: tools.ozone.moderation.defs.modEventAcknowledge.$build({
          acknowledgeAccountSubjects: method === 'accountCascade',
        }),
        ...(method === 'emitEvent' && {
          reportAction: { allOwned: true, ids: [appeal.reportId] },
        }),
      })
      if (method === 'closeReports') {
        await network.ozone.getAgent().tools.ozone.report.closeReports(
          {
            subject: sc.dids.alice,
            includeAllOwned: true,
            reportTypes: [tools.ozone.report.defs.ReasonAppeal],
            actionEventId: accountEvent.id,
          },
          {
            headers: await network.ozone.modHeaders(
              tools.ozone.report.closeReports.$lxm,
            ),
          },
        )
      }
      const closed = await mod.queryReports({
        subject: appeal.subjectId,
        status: 'closed',
      })
      expect(
        closed.reports.find((report) => report.id === appeal.reportId)
          ?.actionEventIds,
      ).toEqual([appeal.action.id, accountEvent.id])
      const view = await detail(appeal.subjectId)
      expect(view.appeal).toMatchObject({ state: 'resolved' })
      expect(view.appeal).not.toHaveProperty('outcome')
      const notifications = await resolutionNotifications(appeal.subjectId)
      expect(notifications[0]).toBeDefined()
      expect(notifications[0].target).not.toHaveProperty('appealOutcome')
    },
  )

  it('rejects linking a content correction to an account appeal', async ({
    network,
    sc,
    appeals: { startAppeal, detail, resolutionNotifications, activity },
  }) => {
    const mod = network.ozone.getModClient()
    const appeal = await startAppeal('label', 'account')
    const notificationsBefore = await resolutionNotifications(appeal.subjectId)
    const post = await sc.post(sc.dids.alice, 'Content correction')
    const subject = com.atproto.repo.strongRef.$build({
      uri: post.ref.uriStr,
      cid: post.ref.cidStr,
    })
    await network.processAll()
    await mod.emitEvent({
      subject,
      event: tools.ozone.moderation.defs.modEventLabel.$build({
        createLabelVals: ['spam'],
        negateLabelVals: [],
      }),
    })
    await expect(
      mod.emitEvent({
        subject,
        event: tools.ozone.moderation.defs.modEventLabel.$build({
          createLabelVals: [],
          negateLabelVals: ['spam'],
        }),
        reportAction: {
          subjects: [
            com.atproto.admin.defs.repoRef.$build({ did: sc.dids.alice }),
          ],
          ids: [appeal.reportId],
        },
      }),
    ).rejects.toThrow('additional report subjects require an account event')
    const { data: report } = await mod.agent.tools.ozone.report.getReport(
      { id: appeal.reportId },
      {
        headers: await network.ozone.modHeaders(
          tools.ozone.report.getReport.$lxm,
        ),
      },
    )
    expect(report.status).not.toBe('closed')
    expect(report.actionEventIds).toEqual([appeal.action.id])
    const view = await detail(appeal.subjectId)
    expect(view.appeal).toMatchObject({ state: 'pending' })
    expect(view.appeal).not.toHaveProperty('outcome')
    expect(view.enforcement.labels).toContain('spam')
    const notifications = await resolutionNotifications(appeal.subjectId)
    expect(notifications).toEqual(notificationsBefore)
    expect((await detail(post.ref.uriStr)).enforcement.labels).toContain('spam')
    await activity(appeal.reportId, 'closeActivity')
  })

  it('does not infer an appeal outcome from the action being appealed', async ({
    network,
    appeals: { startAppeal, detail, resolutionNotifications },
  }) => {
    const appeal = await startAppeal()
    await network.ozone.getAgent().tools.ozone.report.closeReports(
      { subject: appeal.subjectId, actionEventId: appeal.action.id },
      {
        headers: await network.ozone.modHeaders(
          tools.ozone.report.closeReports.$lxm,
        ),
      },
    )
    const view = await detail(appeal.subjectId)
    expect(view.appeal).toMatchObject({ state: 'resolved' })
    expect(view.appeal).not.toHaveProperty('outcome')
    const notifications = await resolutionNotifications(appeal.subjectId)
    expect(notifications[0]).toBeDefined()
    expect(notifications[0].target).not.toHaveProperty('appealOutcome')
  })

  it.for(['record', 'account'] as const)(
    'exposes approval for a %s label appeal closed by label removal',
    async (
      scope,
      { network, appeals: { startAppeal, assertOutcome, detail } },
    ) => {
      const mod = network.ozone.getModClient()
      const appeal = await startAppeal('label', scope)
      await mod.emitEvent({
        subject: appeal.subject,
        event: {
          $type: tools.ozone.moderation.defs.modEventLabel.$type,
          createLabelVals: [],
          negateLabelVals: ['spam'],
        },
        reportAction: {
          ids: [appeal.reportId],
          note: 'PRIVATE RESOLUTION NOTE',
        },
      })
      await assertOutcome(appeal.subjectId, 'approved', false)
      expect((await detail(appeal.subjectId)).appeal).toMatchObject({
        appealedAction: 'label',
        resolutionAction: 'labelRemoved',
      })
    },
  )

  it.for(['record', 'account'] as const)(
    'closes and attaches the reversal for an approved %s takedown appeal',
    async (
      scope,
      { network, appeals: { startAppeal, assertOutcome, detail } },
    ) => {
      const mod = network.ozone.getModClient()
      const appeal = await startAppeal('takedown', scope)
      const reversed = await mod.emitEvent({
        subject: appeal.subject,
        event: {
          $type: tools.ozone.moderation.defs.modEventReverseTakedown.$type,
        },
        reportAction: { ids: [appeal.reportId], note: 'PRIVATE REVERSAL NOTE' },
      })
      const { reports } = await mod.queryReports({
        subject: appeal.subjectId,
        status: 'closed',
      })
      expect(
        reports.find((report) => report.id === appeal.reportId)?.actionEventIds,
      ).toEqual([appeal.action.id, reversed.id])
      await assertOutcome(appeal.subjectId, 'approved', false)
      expect((await detail(appeal.subjectId)).appeal).toMatchObject({
        appealedAction: 'takedown',
        resolutionAction: 'takedownReversed',
      })
    },
  )

  it('does not infer approval from a new label applied while closing an appeal', async ({
    network,
    sc,
    appeals: { startAppeal, assertOutcome },
  }) => {
    const mod = network.ozone.getModClient()
    const appeal = await startAppeal()
    await resetInbox(network.ozone.ctx.db)
    await mod.emitEvent({
      subject: appeal.subject,
      event: {
        $type: tools.ozone.moderation.defs.modEventLabel.$type,
        createLabelVals: ['porn'],
        negateLabelVals: [],
      },
      reportAction: { ids: [appeal.reportId] },
    })
    await assertOutcome(appeal.subjectId, 'denied')
    const pushes = await claimPushNotifications(network.ozone.ctx.db, 50)
    expect(
      pushes.notifications
        .filter((n) => n.recipientDid === sc.dids.alice)
        .map((n) => n.reason)
        .sort(),
    ).toEqual(['actionTaken', 'appealResolved'])
  })

  it('uses the latest closure after reopen and preserves earlier notification outcomes', async ({
    network,
    appeals: {
      startAppeal,
      detail,
      resolutionNotifications,
      assertOutcome,
      activity,
    },
  }) => {
    const mod = network.ozone.getModClient()
    const appeal = await startAppeal()
    const reversed = await mod.emitEvent({
      subject: appeal.subject,
      event: {
        $type: tools.ozone.moderation.defs.modEventLabel.$type,
        createLabelVals: [],
        negateLabelVals: ['spam'],
      },
    })
    await network.ozone.getAgent().tools.ozone.report.closeReports(
      { subject: appeal.subjectId, actionEventId: reversed.id },
      {
        headers: await network.ozone.modHeaders(
          tools.ozone.report.closeReports.$lxm,
        ),
      },
    )
    const approved = await assertOutcome(appeal.subjectId, 'approved')
    await activity(appeal.reportId, 'reopenActivity')
    expect((await detail(appeal.subjectId)).appeal).toMatchObject({
      state: 'pending',
    })
    expect((await detail(appeal.subjectId)).appeal).not.toHaveProperty(
      'outcome',
    )
    await activity(appeal.reportId, 'closeActivity')
    await assertOutcome(appeal.subjectId, 'denied')
    expect(
      (await resolutionNotifications(appeal.subjectId)).find(
        (n) => n.id === approved.id,
      )?.target,
    ).toMatchObject({ appealOutcome: 'approved' })
  })

  it('bounds latest-appeal and closure lookups by the subject page despite repeated appeals', async ({
    network,
    sc,
    appeals: { startAppeal, assertOutcome, activity },
  }) => {
    const mod = network.ozone.getModClient()
    let subjectId = ''
    for (let i = 0; i < 6; i++) {
      const appeal = await startAppeal('label', 'account')
      subjectId = appeal.subjectId
      if (i === 5) {
        await mod.emitEvent({
          subject: appeal.subject,
          event: {
            $type: tools.ozone.moderation.defs.modEventLabel.$type,
            createLabelVals: [],
            negateLabelVals: ['spam'],
          },
          reportAction: { ids: [appeal.reportId] },
        })
      } else {
        await activity(appeal.reportId, 'closeActivity')
      }
    }
    await assertOutcome(subjectId, 'approved', false)

    let query: CompiledQuery<unknown> | undefined
    let subjectCount: number
    {
      using queries = vi.spyOn(
        network.ozone.ctx.db.db.getExecutor(),
        'executeQuery',
      )
      const { data } = await sc.agent.tools.ozone.inbox.listActionedSubjects(
        { filter: 'resolved', limit: 100 },
        { headers: inboxHeaders(network, sc, sc.dids.alice) },
      )
      subjectCount = data.subjects.length
      query = queries.mock.calls
        .map(([compiled]) => compiled)
        .find((compiled) => compiled.sql.includes('report_activity'))
    }
    if (!query) throw new Error('Appeal hydration query not captured')

    // @NOTE Check executed work, not SQL spelling: historical appeals must
    // not multiply report rows or closure lookups for a resolved page.
    type PlanNode = {
      'Relation Name'?: string
      'Index Name'?: string
      'Actual Rows': number
      'Actual Loops': number
      Plans?: PlanNode[]
    }
    const { rows } = await network.ozone.ctx.db.pool.query<{
      'QUERY PLAN': { Plan: PlanNode }[]
    }>(`EXPLAIN (ANALYZE, FORMAT JSON) ${query.sql}`, [...query.parameters])
    function nodes(plan: PlanNode): PlanNode[] {
      return [plan, ...(plan.Plans ?? []).flatMap(nodes)]
    }
    const plan = nodes(rows[0]['QUERY PLAN'][0].Plan)
    const reportScans = plan.filter(
      (node) => node['Relation Name'] === 'report',
    )
    const appealScans = reportScans.filter(
      (node) => node['Index Name'] === 'idx_report_appeal_subject',
    )
    const reportLookup = reportScans.find(
      (node) => node['Index Name'] === 'report_pkey',
    )
    const closureScan = plan.find(
      (node) => node['Relation Name'] === 'report_activity',
    )
    expect(appealScans).toHaveLength(2)
    expect(
      appealScans.every((node) => node['Actual Loops'] === subjectCount),
    ).toBe(true)
    expect(reportLookup?.['Actual Rows']).toBe(1)
    expect(reportLookup?.['Actual Loops']).toBe(subjectCount)
    expect(closureScan?.['Actual Loops']).toBe(subjectCount)
  })

  it.for(['legacy', 'challenged action', 'malformed action'] as const)(
    'omits outcomes for a %s closure without trustworthy resolution evidence',
    async (kind, { network, appeals: { startAppeal, detail, activity } }) => {
      const appeal = await startAppeal()
      const closed = await activity(appeal.reportId, 'closeActivity')
      // @NOTE Historical/malformed metadata cannot be written by the current API.
      await network.ozone.ctx.db.db
        .updateTable('report_activity')
        .set({
          meta:
            kind === 'legacy'
              ? null
              : {
                  actionEventId:
                    kind === 'challenged action'
                      ? appeal.action.id
                      : '999999999999999999999',
                },
        })
        .where('id', '=', closed.data.activity.id)
        .execute()
      expect((await detail(appeal.subjectId)).appeal).toMatchObject({
        state: 'resolved',
      })
      expect((await detail(appeal.subjectId)).appeal).not.toHaveProperty(
        'outcome',
      )
      expect((await detail(appeal.subjectId)).appeal).not.toHaveProperty(
        'resolutionAction',
      )
    },
  )
})
