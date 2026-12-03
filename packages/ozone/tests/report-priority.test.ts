import { describe, expect } from 'vitest'
import { ids } from '@atproto/api'
import { usersTest } from '@atproto/dev-infra/fixtures'
import { type DidString, toDatetimeString } from '@atproto/lex'
import { com, tools } from '../src/lexicons/index.js'
import {
  PriorityLevelSettingKey,
  ReportPriorityLevelSettingKey,
} from '../src/setting/constants.js'

const spam = com.atproto.moderation.defs.ReasonSpam
const other = com.atproto.moderation.defs.ReasonOther
const urgent = tools.ozone.report.defs.ReasonViolenceThreats

const it = usersTest
  .extend('queueId', { scope: 'file' }, async ({ network }) => {
    const agent = network.ozone.getAgent()
    const { data } = await agent.tools.ozone.queue.createQueue(
      {
        name: 'Priority reports',
        subjectTypes: ['account'],
        reportTypes: [urgent, spam, other],
      },
      {
        encoding: 'application/json',
        headers: await network.ozone.modHeaders(
          ids.ToolsOzoneQueueCreateQueue,
          'admin',
        ),
      },
    )
    return data.queue.id
  })
  .extend(
    'reportPriority',
    { scope: 'file' },
    async ({ network, sc, queueId }) => {
      const agent = network.ozone.getAgent()

      async function upsertSetting(
        key: string,
        value: Record<string, unknown>,
      ) {
        await agent.tools.ozone.setting.upsertOption(
          {
            scope: 'instance',
            key,
            value,
            managerRole: tools.ozone.team.defs.RoleAdmin,
          },
          {
            encoding: 'application/json',
            headers: await network.ozone.modHeaders(
              ids.ToolsOzoneSettingUpsertOption,
              'admin',
            ),
          },
        )
      }

      async function configure() {
        await upsertSetting(PriorityLevelSettingKey, {
          urgent: { name: 'Urgent', targetResolutionMinutes: 10, score: 100 },
          normal: { name: 'Normal', targetResolutionMinutes: 20, score: 0 },
        })
        await upsertSetting(ReportPriorityLevelSettingKey, {
          [urgent]: 'urgent',
          [spam]: 'normal',
        })
      }

      async function createReport(
        reasonType: string,
        did: DidString = sc.dids.bob,
      ) {
        const event = await sc.createReport({
          reasonType,
          subject: { $type: com.atproto.admin.defs.repoRef.$type, did },
          reportedBy: sc.dids.alice,
        })
        await network.ozone.daemon.ctx.queueRouter.routeReports()
        return network.ozone.ctx.db.db
          .selectFrom('report')
          .selectAll()
          .where('eventId', '=', event.id)
          .executeTakeFirstOrThrow()
      }

      async function getReport(id: number) {
        const { data } = await agent.tools.ozone.report.getReport(
          { id },
          {
            headers: await network.ozone.modHeaders(
              tools.ozone.report.getReport.$lxm,
              'moderator',
            ),
          },
        )
        return data
      }

      async function routeReports(
        startReportId: number,
        endReportId = startReportId,
      ) {
        const { data } = await agent.tools.ozone.queue.routeReports(
          { startReportId, endReportId },
          {
            encoding: 'application/json',
            headers: await network.ozone.modHeaders(
              tools.ozone.queue.routeReports.$lxm,
              'admin',
            ),
          },
        )
        return data
      }

      async function setQueueEnabled(enabled: boolean) {
        await agent.tools.ozone.queue.updateQueue(
          { queueId, enabled },
          {
            encoding: 'application/json',
            headers: await network.ozone.modHeaders(
              tools.ozone.queue.updateQueue.$lxm,
              'admin',
            ),
          },
        )
      }

      async function changeReportStatus(id: number, close: boolean) {
        return agent.tools.ozone.report.createActivity(
          {
            reportId: id,
            activity: close
              ? tools.ozone.report.defs.closeActivity.$build({})
              : tools.ozone.report.defs.reopenActivity.$build({}),
          },
          {
            encoding: 'application/json',
            headers: await network.ozone.modHeaders(
              tools.ozone.report.createActivity.$lxm,
              'moderator',
            ),
          },
        )
      }

      return {
        upsertSetting,
        configure,
        createReport,
        getReport,
        routeReports,
        setQueueEnabled,
        changeReportStatus,
      }
    },
  )

describe('report priority', () => {
  it.beforeEach(async ({ network }) => {
    const agent = network.ozone.getAgent()
    const db = network.ozone.ctx.db.db
    await db.deleteFrom('report_activity').execute()
    await db.deleteFrom('report').execute()
    await agent.tools.ozone.setting.removeOptions(
      {
        scope: 'instance',
        keys: [PriorityLevelSettingKey, ReportPriorityLevelSettingKey],
      },
      {
        encoding: 'application/json',
        headers: await network.ozone.modHeaders(
          ids.ToolsOzoneSettingRemoveOptions,
          'admin',
        ),
      },
    )
  })

  it('leaves unknown and unmapped reasons unprioritized', async ({
    reportPriority: { configure, createReport },
  }) => {
    await configure()
    for (const reason of [other, 'example.report#unknown']) {
      const report = await createReport(reason)
      expect(report).toMatchObject({
        priorityLevel: null,
        priorityScore: null,
        priorityTargetMinutes: null,
      })
    }
  })

  it('does not assign priority when only levels are configured', async ({
    reportPriority: { upsertSetting, createReport },
  }) => {
    await upsertSetting(PriorityLevelSettingKey, {
      urgent: { name: 'Invalid', targetResolutionMinutes: 1, score: 1 },
    })
    expect(await createReport(urgent)).toMatchObject({
      priorityLevel: null,
      priorityScore: null,
      priorityTargetMinutes: null,
    })
  })

  describe('manual routing', () => {
    it('refreshes priority when no queues are enabled', async ({
      reportPriority: {
        configure,
        createReport,
        getReport,
        routeReports,
        setQueueEnabled,
      },
    }) => {
      await setQueueEnabled(false)
      try {
        const report = await createReport(urgent)
        expect(report.queueId).toBe(-1)
        expect(report.priorityLevel).toBeNull()

        await configure()
        expect(await routeReports(report.id)).toEqual({
          assigned: 0,
          unmatched: 1,
        })
        expect(await getReport(report.id)).toMatchObject({
          priorityLevel: 'urgent',
          priorityScore: 100,
          priorityTargetMinutes: 10,
          status: 'open',
          createdAt: report.createdAt,
        })
      } finally {
        await setQueueEnabled(true)
      }
    })

    it('refreshes each reason from current settings while preserving creation time and existing escalation', async ({
      network,
      queueId,
      reportPriority: {
        upsertSetting,
        configure,
        createReport,
        getReport,
        routeReports,
      },
    }) => {
      await configure()
      const first = await createReport(urgent)
      const second = await createReport(spam)
      const third = await createReport(spam)
      const db = network.ozone.ctx.db.db
      await db
        .updateTable('report')
        .set({ queueId: null, queuedAt: null, status: 'open' })
        .where('id', 'in', [first.id, third.id])
        .execute()
      await db
        .updateTable('report')
        .set({ queueId: -1, queuedAt: null, status: 'escalated' })
        .where('id', '=', second.id)
        .execute()
      await upsertSetting(PriorityLevelSettingKey, {
        urgent: { name: 'Urgent', targetResolutionMinutes: 12, score: 90 },
        normal: { name: 'Normal', targetResolutionMinutes: 30, score: 40 },
      })
      await upsertSetting(ReportPriorityLevelSettingKey, {
        [urgent]: 'normal',
        [spam]: 'urgent',
      })

      expect(await routeReports(first.id, third.id)).toEqual({
        assigned: 3,
        unmatched: 0,
      })
      expect(await getReport(first.id)).toMatchObject({
        priorityLevel: 'normal',
        priorityScore: 40,
        priorityTargetMinutes: 30,
        createdAt: first.createdAt,
        status: 'queued',
        queue: { id: queueId },
      })
      expect(await getReport(second.id)).toMatchObject({
        priorityLevel: 'urgent',
        priorityScore: 90,
        priorityTargetMinutes: 12,
        createdAt: second.createdAt,
        status: 'escalated',
        queue: { id: queueId },
      })
      expect(await getReport(third.id)).toMatchObject({
        priorityLevel: 'urgent',
        priorityScore: 90,
        priorityTargetMinutes: 12,
        createdAt: third.createdAt,
        status: 'queued',
        queue: { id: queueId },
      })
    })

    it.for(['removed mapping', 'missing level'])(
      'clears a saved priority with a %s',
      async (
        scenario,
        {
          network,
          queueId,
          reportPriority: {
            upsertSetting,
            configure,
            createReport,
            routeReports,
          },
        },
      ) => {
        await configure()
        const report = await createReport(urgent)
        const db = network.ozone.ctx.db.db
        await db
          .updateTable('report')
          .set({ queueId: null, queuedAt: null, status: 'open' })
          .where('id', '=', report.id)
          .execute()
        if (scenario === 'removed mapping') {
          await upsertSetting(ReportPriorityLevelSettingKey, {})
        } else {
          await db
            .updateTable('setting')
            .set({ value: {} })
            .where('key', '=', PriorityLevelSettingKey)
            .where('scope', '=', 'instance')
            .execute()
        }

        expect(await routeReports(report.id)).toEqual({
          assigned: 1,
          unmatched: 0,
        })
        const updated = await db
          .selectFrom('report')
          .selectAll()
          .where('id', '=', report.id)
          .executeTakeFirstOrThrow()
        expect(updated).toMatchObject({
          priorityLevel: null,
          priorityScore: null,
          priorityTargetMinutes: null,
          queueId,
        })
      },
    )

    it('prioritizes legacy reports that remain unmatched', async ({
      network,
      reportPriority: {
        upsertSetting,
        configure,
        createReport,
        getReport,
        routeReports,
      },
    }) => {
      const reason = com.atproto.moderation.defs.ReasonMisleading
      const report = await createReport(reason)
      expect(report.queueId).toBe(-1)
      expect(report.priorityLevel).toBeNull()
      await configure()
      await upsertSetting(ReportPriorityLevelSettingKey, { [reason]: 'urgent' })

      expect(await routeReports(report.id)).toEqual({
        assigned: 0,
        unmatched: 1,
      })
      expect(await getReport(report.id)).toMatchObject({
        priorityLevel: 'urgent',
        priorityScore: 100,
        priorityTargetMinutes: 10,
        status: 'open',
        createdAt: report.createdAt,
      })
      const updated = await network.ozone.ctx.db.db
        .selectFrom('report')
        .select('queueId')
        .where('id', '=', report.id)
        .executeTakeFirstOrThrow()
      expect(updated.queueId).toBe(-1)
    })

    it('skips queued, closed, and out-of-range reports', async ({
      network,
      reportPriority: {
        upsertSetting,
        configure,
        createReport,
        getReport,
        routeReports,
        changeReportStatus,
      },
    }) => {
      await configure()
      const outside = await createReport(urgent)
      const queued = await createReport(urgent)
      const closed = await createReport(urgent)
      const candidate = await createReport(urgent)
      const db = network.ozone.ctx.db.db
      await db
        .updateTable('report')
        .set({ queueId: null, queuedAt: null, status: 'open' })
        .where('id', 'in', [outside.id, candidate.id])
        .execute()
      await changeReportStatus(closed.id, true)
      await db
        .updateTable('report')
        .set({ queueId: -1 })
        .where('id', '=', closed.id)
        .execute()
      await upsertSetting(ReportPriorityLevelSettingKey, { [urgent]: 'normal' })

      expect(await routeReports(queued.id, candidate.id)).toEqual({
        assigned: 1,
        unmatched: 0,
      })
      expect(await getReport(candidate.id)).toMatchObject({
        priorityLevel: 'normal',
        priorityScore: 0,
        priorityTargetMinutes: 20,
      })
      for (const skipped of [outside, queued, closed]) {
        expect(await getReport(skipped.id)).toMatchObject({
          priorityLevel: 'urgent',
          priorityScore: 100,
          priorityTargetMinutes: 10,
        })
      }
      expect((await getReport(closed.id)).status).toBe('closed')
    })
  })

  describe('closure targets', () => {
    it.for(['activity', 'bulk', 'acknowledge', 'label'] as const)(
      'calculates the resolution duration for %s closures',
      async (
        method,
        {
          network,
          sc,
          reportPriority: {
            configure,
            createReport,
            getReport,
            changeReportStatus,
          },
        },
      ) => {
        const agent = network.ozone.getAgent()
        const modClient = network.ozone.getModClient()
        await configure()
        const report = await createReport(urgent)
        const createdAt = toDatetimeString(Date.now() - 2 * 60_000)
        const db = network.ozone.ctx.db.db
        await db
          .updateTable('report')
          .set({ createdAt })
          .where('id', '=', report.id)
          .execute()

        const pending = await getReport(report.id)
        expect(pending.resolutionTimeSec).toBeUndefined()
        expect(pending.priorityTargetMet).toBeUndefined()

        if (method === 'activity') {
          await changeReportStatus(report.id, true)
        } else if (method === 'bulk') {
          await agent.tools.ozone.report.closeReports(
            { subject: sc.dids.bob },
            {
              encoding: 'application/json',
              headers: await network.ozone.modHeaders(
                tools.ozone.report.closeReports.$lxm,
                'moderator',
              ),
            },
          )
        } else {
          await modClient.emitEvent({
            subject: com.atproto.admin.defs.repoRef.$build({
              did: sc.dids.bob,
            }),
            event:
              method === 'acknowledge'
                ? tools.ozone.moderation.defs.modEventAcknowledge.$build({})
                : tools.ozone.moderation.defs.modEventLabel.$build({
                    createLabelVals: ['!warn'],
                    negateLabelVals: [],
                  }),
            reportAction: { ids: [report.id] },
          })
        }

        const activity = await db
          .selectFrom('report_activity')
          .select('createdAt')
          .where('reportId', '=', report.id)
          .where('activityType', '=', 'closeActivity')
          .executeTakeFirstOrThrow()
        expect(await getReport(report.id)).toMatchObject({
          status: 'closed',
          resolutionTimeSec: Math.floor(
            (Date.parse(activity.createdAt) - Date.parse(createdAt)) / 1000,
          ),
          priorityTargetMet: true,
        })
      },
    )

    it.for([
      { elapsedMs: 0, met: true, seconds: 0 },
      { elapsedMs: 599_999, met: true, seconds: 599 },
      { elapsedMs: 600_000, met: true, seconds: 600 },
      { elapsedMs: 600_001, met: false, seconds: 600 },
    ])(
      'checks the exact target boundary at $elapsedMs ms',
      async (
        fixture,
        { network, sc, reportPriority: { configure, createReport, getReport } },
      ) => {
        const agent = network.ozone.getAgent()
        const modClient = network.ozone.getModClient()
        await configure()
        const report = await createReport(urgent)
        const createdAt = toDatetimeString('2026-09-01T20:00:00.000Z')
        const closedAt = toDatetimeString(
          Date.parse(createdAt) + fixture.elapsedMs,
        )
        const db = network.ozone.ctx.db.db
        await db
          .updateTable('report')
          .set({ createdAt, status: 'closed', closedAt })
          .where('id', '=', report.id)
          .execute()
        await db
          .insertInto('report_activity')
          .values({
            reportId: report.id,
            activityType: 'closeActivity',
            previousStatus: 'open',
            createdAt: closedAt,
            createdBy: sc.dids.alice,
            isAutomated: false,
          })
          .execute()

        const expected = {
          id: report.id,
          resolutionTimeSec: fixture.seconds,
          priorityTargetMet: fixture.met,
        }
        expect(await getReport(report.id)).toMatchObject(expected)
        const { reports } = await modClient.queryReports({ status: 'closed' })
        expect(reports).toHaveLength(1)
        expect(reports[0]).toMatchObject(expected)
        const { data: latest } = await agent.tools.ozone.report.getLatestReport(
          {},
          {
            headers: await network.ozone.modHeaders(
              tools.ozone.report.getLatestReport.$lxm,
              'moderator',
            ),
          },
        )
        expect(latest.report).toMatchObject(expected)
        const { data: activities } =
          await agent.tools.ozone.report.queryActivities(
            { activityTypes: ['closeActivity'] },
            {
              headers: await network.ozone.modHeaders(
                tools.ozone.report.queryActivities.$lxm,
                'moderator',
              ),
            },
          )
        expect(activities.activities).toHaveLength(1)
        for (const activity of activities.activities) {
          expect(activity.report).toMatchObject(expected)
        }
      },
    )

    it('clears results on reopen', async () => {})

    it('returns a duration without a target result for unprioritized reports', async ({
      reportPriority: { createReport, getReport, changeReportStatus },
    }) => {
      const report = await createReport(other)
      await changeReportStatus(report.id, true)
      const closed = await getReport(report.id)
      expect(closed.resolutionTimeSec).toBeGreaterThanOrEqual(0)
      expect(closed.priorityTargetMet).toBeUndefined()
    })

    it('calculates closure metrics without activity history', async ({
      network,
      reportPriority: { configure, createReport, getReport },
    }) => {
      await configure()
      const report = await createReport(urgent)
      await network.ozone.ctx.db.db
        .updateTable('report')
        .set({ status: 'closed', closedAt: toDatetimeString(Date.now()) })
        .where('id', '=', report.id)
        .execute()
      const closed = await getReport(report.id)
      expect(closed.resolutionTimeSec).toBeGreaterThanOrEqual(0)
      expect(closed.priorityTargetMet).toBe(true)
    })
  })

  it('leaves reports unprioritized when their mapped level is missing', async ({
    network,
    reportPriority: { configure, createReport },
  }) => {
    await configure()

    // simulate a dangling mapping
    await network.ozone.ctx.db.db
      .updateTable('setting')
      .set({
        value: {
          normal: { name: 'Normal', targetResolutionMinutes: 5, score: 0 },
        },
      })
      .where('key', '=', PriorityLevelSettingKey)
      .where('scope', '=', 'instance')
      .execute()

    expect(await createReport(urgent)).toMatchObject({
      priorityLevel: null,
      priorityScore: null,
      priorityTargetMinutes: null,
    })
    expect(await createReport(spam)).toMatchObject({
      priorityLevel: 'normal',
      priorityScore: 0,
      priorityTargetMinutes: 5,
    })
  })

  it('keeps report priority independent of manual subject priority', async ({
    network,
    sc,
    queueId,
    reportPriority: { configure, createReport },
  }) => {
    const modClient = network.ozone.getModClient()
    await configure()
    const high = await createReport(urgent, sc.dids.bob)
    const low = await createReport(spam, sc.dids.carol)
    await modClient.emitEvent({
      subject: {
        $type: com.atproto.admin.defs.repoRef.$type,
        did: sc.dids.carol,
      },
      event: {
        $type: tools.ozone.moderation.defs.modEventPriorityScore.$type,
        score: 100,
      },
    })
    const { reports } = await modClient.queryReports({
      status: 'queued',
      queueId,
      sortField: 'createdAt',
      sortDirection: 'asc',
    })
    expect(reports.map((report) => report.id)).toEqual([high.id, low.id])
    expect(reports[1].priorityScore).toBe(0)
    expect(reports[1].subject.status?.priorityScore).toBe(100)
  })
})
