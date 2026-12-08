import { sql } from 'kysely'
import { describe, expect } from 'vitest'
import { ComAtprotoModerationDefs, ids } from '@atproto/api'
import type {
  ToolsOzoneReportAssignModerator,
  ToolsOzoneReportGetAssignments,
  ToolsOzoneReportListActivities,
  ToolsOzoneReportUnassignModerator,
} from '@atproto/api'
import { type TestNetwork, usersSeed } from '@atproto/dev-env'
import { tools } from '../src/lexicons/index.js'
import { ozoneTestWithSeed } from './_fixtures.js'

const clearQueues = async (network: TestNetwork) => {
  await network.ozone.ctx.db.db.deleteFrom('report_queue').execute()
}
const clearAssignments = async (network: TestNetwork) => {
  await network.ozone.ctx.db.db.deleteFrom('moderator_assignment').execute()
}

const createQueue = async (
  network: TestNetwork,
  name: string,
  reportTypes: string[],
) => {
  const agent = network.ozone.getAgent()
  const { data } = await agent.tools.ozone.queue.createQueue(
    {
      name,
      subjectTypes: ['account'],
      reportTypes,
    },
    {
      encoding: 'application/json',
      headers: await network.ozone.modHeaders(
        ids.ToolsOzoneQueueCreateQueue,
        'admin',
      ),
    },
  )
  return data
}

const getReportStatus = async (network: TestNetwork, reportId: number) => {
  const row = await network.ozone.ctx.db.db
    .selectFrom('report')
    .select('status')
    .where('id', '=', reportId)
    .executeTakeFirstOrThrow()
  return row.status
}

const it = ozoneTestWithSeed(async (sc) => {
  await usersSeed(sc)
  await sc.network.processAll()
  await clearAssignments(sc.network)
  await clearQueues(sc.network)
})
  // @NOTE auto: the reports of every test are routed to this queue, whether
  // or not the test reads its id.
  .extend('queueId', { scope: 'file', auto: true }, async ({ sc }) => {
    const queue = await createQueue(sc.network, 'Report Queue', [
      'com.atproto.moderation.defs#reasonSpam',
    ])
    return queue.queue.id
  })
  .extend('reportAssignment', { scope: 'file' }, async ({ network, sc }) => {
    const agent = network.ozone.getAgent()

    const assignReport = async (
      input: ToolsOzoneReportAssignModerator.InputSchema,
      callerRole: 'admin' | 'moderator' | 'triage' = 'moderator',
    ) => {
      const { data } = await agent.tools.ozone.report.assignModerator(input, {
        encoding: 'application/json',
        headers: await network.ozone.modHeaders(
          ids.ToolsOzoneReportAssignModerator,
          callerRole,
        ),
      })
      return data
    }

    const unassignReport = async (
      input: ToolsOzoneReportUnassignModerator.InputSchema,
      callerRole: 'admin' | 'moderator' | 'triage' = 'moderator',
    ) => {
      const { data } = await agent.tools.ozone.report.unassignModerator(input, {
        encoding: 'application/json',
        headers: await network.ozone.modHeaders(
          ids.ToolsOzoneReportUnassignModerator,
          callerRole,
        ),
      })
      return data
    }

    const getAssignments = async (
      input: ToolsOzoneReportGetAssignments.QueryParams,
      callerRole: 'admin' | 'moderator' | 'triage' = 'moderator',
    ) => {
      const { data } = await agent.tools.ozone.report.getAssignments(input, {
        headers: await network.ozone.modHeaders(
          ids.ToolsOzoneReportGetAssignments,
          callerRole,
        ),
      })
      return data
    }

    const listActivities = async (
      params: ToolsOzoneReportListActivities.QueryParams,
      callerRole: 'admin' | 'moderator' | 'triage' = 'admin',
    ) => {
      const { data } = await agent.tools.ozone.report.listActivities(params, {
        headers: await network.ozone.modHeaders(
          ids.ToolsOzoneReportListActivities,
          callerRole,
        ),
      })
      return data
    }

    const createReport = async (): Promise<number> => {
      const event = await sc.createReport({
        reasonType: ComAtprotoModerationDefs.REASONSPAM,
        subject: {
          $type: 'com.atproto.admin.defs#repoRef',
          did: sc.dids.bob,
        },
        reportedBy: sc.dids.alice,
      })
      // @NOTE Flush queue assignment before exercising moderator assignments.
      await network.processAll()
      const report = await network.ozone.ctx.db.db
        .selectFrom('report')
        .select('id')
        .where('eventId', '=', event.id)
        .executeTakeFirstOrThrow()
      return report.id
    }

    return {
      assignReport,
      unassignReport,
      getAssignments,
      listActivities,
      createReport,
    }
  })

describe('report-assignment', () => {
  it('can get assignment history', async ({
    reportAssignment: { assignReport, getAssignments, createReport },
  }) => {
    const reportId = await createReport()
    await assignReport({ reportId }, 'moderator')
    const result = await getAssignments({ reportIds: [reportId] })
    expect(result.assignments.length).toBe(1)
  })

  it('moderator can assign', async ({
    network,
    reportAssignment: { assignReport, createReport },
  }) => {
    const reportId = await createReport()
    const assignment = await assignReport({ reportId }, 'moderator')
    expect(assignment.reportId).toBe(reportId)
    expect(assignment.moderator?.did).toBe(network.ozone.moderatorAccnt.did)
    expect(new Date(assignment.endAt!).getTime()).toBeGreaterThanOrEqual(
      new Date().getTime(),
    )
  })

  it('moderator can refresh assignment', async ({
    network,
    reportAssignment: { assignReport, createReport },
  }) => {
    const reportId = await createReport()
    const assignment1 = await assignReport({ reportId }, 'moderator')
    const assignment2 = await assignReport({ reportId }, 'moderator')
    expect(assignment2.moderator?.did).toBe(network.ozone.moderatorAccnt.did)
    expect(new Date(assignment2.endAt!).getTime()).toBeGreaterThan(
      new Date(assignment1.endAt!).getTime(),
    )
  })

  it('moderator can assign then un-assign a report', async ({
    reportAssignment: { assignReport, unassignReport, createReport },
  }) => {
    const reportId = await createReport()
    await assignReport({ reportId }, 'moderator')
    const assignment = await unassignReport({ reportId }, 'moderator')
    expect(new Date(assignment.endAt!).getTime()).toBeLessThanOrEqual(
      new Date().getTime(),
    )
  })

  it('assignment can be exchanged', async ({
    network,
    reportAssignment: { assignReport, unassignReport, createReport },
  }) => {
    const reportId = await createReport()
    await assignReport({ reportId }, 'admin')
    await unassignReport({ reportId }, 'moderator')
    const assignment = await assignReport({ reportId }, 'moderator')
    expect(assignment.reportId).toBe(reportId)
    expect(assignment.moderator?.did).toBe(network.ozone.moderatorAccnt.did)
    expect(new Date(assignment.endAt!).getTime()).toBeGreaterThanOrEqual(
      new Date().getTime(),
    )
  })

  it('invalid assignment throws error', async ({
    reportAssignment: { assignReport },
  }) => {
    const reportId = 999999
    await expect(assignReport({ reportId }, 'moderator')).rejects.toThrow(
      'Invalid report',
    )
  })

  it('invalid unassignment throws error', async ({
    reportAssignment: { unassignReport, createReport },
  }) => {
    const reportId = await createReport()
    await expect(unassignReport({ reportId }, 'moderator')).rejects.toThrow(
      'Report is not assigned',
    )
  })

  describe('pagination', () => {
    it('paginates assignments with limit', async ({
      network,
      reportAssignment: { assignReport, getAssignments, createReport },
    }) => {
      await clearAssignments(network)
      const r1 = await createReport()
      const r2 = await createReport()
      const r3 = await createReport()
      await assignReport({ reportId: r1 }, 'admin')
      await assignReport({ reportId: r2 }, 'admin')
      await assignReport({ reportId: r3 }, 'admin')

      const firstPage = await getAssignments({ limit: 2 })
      expect(firstPage.assignments.length).toBe(2)
      expect(firstPage.cursor).toBeDefined()
    })

    it('returns all results when limit exceeds total', async ({
      network,
      reportAssignment: { assignReport, getAssignments, createReport },
    }) => {
      await clearAssignments(network)
      const r1 = await createReport()
      const r2 = await createReport()
      await assignReport({ reportId: r1 }, 'admin')
      await assignReport({ reportId: r2 }, 'admin')

      const result = await getAssignments({ limit: 50 })
      expect(result.assignments.length).toBe(2)
      expect(result.cursor).toBeDefined()
    })

    it('fetches next page using cursor', async ({
      network,
      reportAssignment: { assignReport, getAssignments, createReport },
    }) => {
      await clearAssignments(network)
      const r1 = await createReport()
      const r2 = await createReport()
      const r3 = await createReport()
      await assignReport({ reportId: r1 }, 'admin')
      await assignReport({ reportId: r2 }, 'admin')
      await assignReport({ reportId: r3 }, 'admin')

      const firstPage = await getAssignments({ limit: 2 })
      expect(firstPage.assignments.length).toBe(2)
      expect(firstPage.cursor).toBeDefined()

      const secondPage = await getAssignments({
        limit: 2,
        cursor: firstPage.cursor,
      })
      expect(secondPage.assignments.length).toBe(1)
      expect(secondPage.cursor).toBeDefined()

      // Ensure no overlap between pages
      const firstPageIds = firstPage.assignments.map((a) => a.id)
      const secondPageIds = secondPage.assignments.map((a) => a.id)
      for (const id of secondPageIds) {
        expect(firstPageIds).not.toContain(id)
      }
    })

    it('returns all assignments across pages', async ({
      network,
      reportAssignment: { assignReport, getAssignments, createReport },
    }) => {
      await clearAssignments(network)
      const r1 = await createReport()
      const r2 = await createReport()
      const r3 = await createReport()
      await assignReport({ reportId: r1 }, 'admin')
      await assignReport({ reportId: r2 }, 'admin')
      await assignReport({ reportId: r3 }, 'admin')

      // Collect all assignments via pagination
      const allAssignments: typeof firstPage.assignments = []
      let cursor: string | undefined
      const firstPage = await getAssignments({ limit: 1 })
      allAssignments.push(...firstPage.assignments)
      cursor = firstPage.cursor

      while (cursor) {
        const page = await getAssignments({ limit: 1, cursor })
        allAssignments.push(...page.assignments)
        cursor = page.cursor
      }

      expect(allAssignments.length).toBe(3)
      // Verify all unique
      const ids = allAssignments.map((a) => a.id)
      expect(new Set(ids).size).toBe(3)
    })

    it('applies filters alongside pagination', async ({
      network,
      reportAssignment: { assignReport, getAssignments, createReport },
    }) => {
      await clearAssignments(network)
      const r1 = await createReport()
      const r2 = await createReport()
      const r3 = await createReport()
      await assignReport({ reportId: r1 }, 'admin')
      await assignReport({ reportId: r2 }, 'admin')
      await assignReport({ reportId: r3 }, 'moderator')

      const result = await getAssignments({
        dids: [network.ozone.adminAccnt.did],
        limit: 1,
      })
      expect(result.assignments.length).toBe(1)
      expect(result.assignments[0].moderator?.did).toBe(
        network.ozone.adminAccnt.did,
      )
      expect(result.cursor).toBeDefined()

      const nextPage = await getAssignments({
        dids: [network.ozone.adminAccnt.did],
        limit: 1,
        cursor: result.cursor,
      })
      expect(nextPage.assignments.length).toBe(1)
      expect(nextPage.assignments[0].moderator?.did).toBe(
        network.ozone.adminAccnt.did,
      )
    })
  })

  it('hydrates queue when queueId is provided', async ({
    queueId,
    reportAssignment: { assignReport, createReport },
  }) => {
    const reportId = await createReport()
    const assignment = await assignReport({ reportId, queueId }, 'admin')
    expect(assignment.reportId).toBe(reportId)
    expect(assignment.queue).toBeDefined()
    expect(assignment.queue!.id).toBe(queueId)
    expect(assignment.queue!.name).toBe('Report Queue')
    expect(assignment.queue!.subjectTypes).toEqual(['account'])
  })

  it('omits queue when no queueId is provided', async ({
    reportAssignment: { assignReport, createReport },
  }) => {
    const reportId = await createReport()
    const assignment = await assignReport({ reportId }, 'admin')
    expect(assignment.reportId).toBe(reportId)
    expect(assignment.queue).toBeUndefined()
  })

  it('hydrates queue in getAssignments', async ({
    network,
    queueId,
    reportAssignment: { assignReport, getAssignments, createReport },
  }) => {
    await clearAssignments(network)
    const reportId = await createReport()
    await assignReport({ reportId, queueId }, 'admin')
    const result = await getAssignments({ reportIds: [reportId] })
    expect(result.assignments.length).toBe(1)
    expect(result.assignments[0].queue).toBeDefined()
    expect(result.assignments[0].queue!.id).toBe(queueId)
    expect(result.assignments[0].queue!.name).toBe('Report Queue')
  })

  it('cannot double assign', async ({
    reportAssignment: { assignReport, createReport },
  }) => {
    const reportId = await createReport()
    await assignReport({ reportId }, 'moderator')
    await expect(assignReport({ reportId }, 'admin')).rejects.toThrow(
      'Report already assigned',
    )
  })

  describe('isPermanent', () => {
    it('creates a permanent assignment with no endAt', async ({
      reportAssignment: { assignReport, createReport },
    }) => {
      const reportId = await createReport()
      const assignment = await assignReport(
        { reportId, isPermanent: true },
        'moderator',
      )
      expect(assignment.reportId).toBe(reportId)
      expect(assignment.endAt).toBeUndefined()
    })

    it('upgrades an active assignment to permanent', async ({
      reportAssignment: { assignReport, createReport },
    }) => {
      const reportId = await createReport()
      const temp = await assignReport({ reportId }, 'moderator')
      expect(temp.endAt).toBeDefined()

      const permanent = await assignReport(
        { reportId, isPermanent: true },
        'moderator',
      )
      expect(permanent.id).toBe(temp.id)
      expect(permanent.endAt).toBeUndefined()
    })

    it('permanent assignment is unassignable', async ({
      reportAssignment: { assignReport, unassignReport, createReport },
    }) => {
      const reportId = await createReport()
      await assignReport({ reportId, isPermanent: true }, 'moderator')
      const unassigned = await unassignReport({ reportId }, 'moderator')
      expect(new Date(unassigned.endAt!).getTime()).toBeLessThanOrEqual(
        new Date().getTime(),
      )
    })

    it('throws AlreadyAssigned when another user has a permanent assignment', async ({
      reportAssignment: { assignReport, createReport },
    }) => {
      const reportId = await createReport()
      await assignReport({ reportId, isPermanent: true }, 'moderator')
      await expect(
        assignReport({ reportId, isPermanent: true }, 'admin'),
      ).rejects.toThrow('Report already assigned')
    })

    it('throws AlreadyAssigned for non-permanent assignment when another user holds permanent', async ({
      reportAssignment: { assignReport, createReport },
    }) => {
      const reportId = await createReport()
      await assignReport({ reportId, isPermanent: true }, 'moderator')
      await expect(assignReport({ reportId }, 'admin')).rejects.toThrow(
        'Report already assigned',
      )
    })

    it('records assignedTo in activity meta when admin assigns to another mod', async ({
      network,
      reportAssignment: { assignReport, listActivities, createReport },
    }) => {
      const reportId = await createReport()
      const assignment = await assignReport(
        { reportId, isPermanent: true, did: network.ozone.moderatorAccnt.did },
        'admin',
      )
      expect(assignment.reportId).toBe(reportId)
      expect(assignment.moderator?.did).toBe(network.ozone.moderatorAccnt.did)

      const { activities } = await listActivities({ reportId })
      const assignmentActivity = activities.find(
        (a) =>
          a.activity.$type === 'tools.ozone.report.defs#assignmentActivity',
      )
      expect(assignmentActivity).toBeDefined()
      expect(assignmentActivity!.meta?.assignedTo).toBe(
        network.ozone.moderatorAccnt.did,
      )
      expect(assignmentActivity!.createdBy).toBe(network.ozone.adminAccnt.did)
    })

    it('non-admin cannot assign to a different user', async ({
      network,
      reportAssignment: { assignReport, createReport },
    }) => {
      const reportId = await createReport()
      await expect(
        assignReport(
          { reportId, isPermanent: true, did: network.ozone.adminAccnt.did },
          'moderator',
        ),
      ).rejects.toThrow('Unauthorized')
    })

    it('assignedTo equals createdBy when mod assigns to self', async ({
      network,
      reportAssignment: { assignReport, listActivities, createReport },
    }) => {
      const reportId = await createReport()
      await assignReport(
        { reportId, isPermanent: true, did: network.ozone.moderatorAccnt.did },
        'moderator',
      )

      const { activities } = await listActivities({ reportId })
      const assignmentActivity = activities.find(
        (a) =>
          a.activity.$type === 'tools.ozone.report.defs#assignmentActivity',
      )
      expect(assignmentActivity).toBeDefined()
      expect(assignmentActivity!.meta?.assignedTo).toBe(
        network.ozone.moderatorAccnt.did,
      )
      expect(assignmentActivity!.createdBy).toBe(
        network.ozone.moderatorAccnt.did,
      )
    })

    it('same user can call isPermanent again idempotently', async ({
      reportAssignment: { assignReport, createReport },
    }) => {
      const reportId = await createReport()
      await assignReport({ reportId, isPermanent: true }, 'moderator')
      const again = await assignReport(
        { reportId, isPermanent: true },
        'moderator',
      )
      expect(again.endAt).toBeUndefined()
    })

    it('permanent assignment appears in onlyActive filter', async ({
      network,
      reportAssignment: { assignReport, getAssignments, createReport },
    }) => {
      await clearAssignments(network)
      const reportId = await createReport()
      await assignReport({ reportId, isPermanent: true }, 'moderator')
      const result = await getAssignments({ reportIds: [reportId] })
      expect(result.assignments.length).toBe(1)
      expect(result.assignments[0].endAt).toBeUndefined()
    })
  })

  describe('unassignment activity', () => {
    it.for([
      { status: 'assigned', withQueue: false, expectedStatus: 'open' },
      { status: 'assigned', withQueue: true, expectedStatus: 'queued' },
      { status: 'closed', withQueue: false, expectedStatus: 'closed' },
      { status: 'closed', withQueue: true, expectedStatus: 'closed' },
      { status: 'escalated', withQueue: false, expectedStatus: 'escalated' },
      { status: 'escalated', withQueue: true, expectedStatus: 'escalated' },
    ])(
      'records who unassigned a $status report (withQueue=$withQueue)',
      async (
        { status, withQueue, expectedStatus },
        {
          network,
          queueId,
          reportAssignment: {
            assignReport,
            unassignReport,
            getAssignments,
            listActivities,
            createReport,
          },
        },
      ) => {
        const reportId = await createReport()
        await assignReport({
          reportId,
          queueId: withQueue ? queueId : undefined,
          isPermanent: true,
        })
        await network.ozone.ctx.db.db
          .updateTable('report')
          .set({ status })
          .where('id', '=', reportId)
          .execute()

        const before = Date.now()
        const assignment = await unassignReport({ reportId }, 'admin')
        const { activities } = await listActivities({ reportId })
        const unassignments = activities.filter(
          (a) =>
            a.activity.$type ===
            tools.ozone.report.defs.unassignmentActivity.$type,
        )
        expect(unassignments).toHaveLength(1)
        expect(unassignments[0]).toMatchObject({
          activity: {
            previousStatus: status,
            nextStatus: expectedStatus,
          },
          createdBy: network.ozone.adminAccnt.did,
          isAutomated: false,
          internalNote: `Report unassigned from ${network.ozone.moderatorAccnt.did}.`,
          meta: { unassignedFrom: network.ozone.moderatorAccnt.did },
          createdAt: assignment.endAt,
        })
        expect(
          new Date(unassignments[0].createdAt).getTime(),
        ).toBeGreaterThanOrEqual(before)
        expect(
          new Date(unassignments[0].createdAt).getTime(),
        ).toBeLessThanOrEqual(Date.now())
        const report = await network.ozone.ctx.db.db
          .selectFrom('report')
          .select(['status', 'assignedTo', 'assignedAt'])
          .where('id', '=', reportId)
          .executeTakeFirstOrThrow()
        expect(report).toEqual({
          status: expectedStatus,
          assignedTo: null,
          assignedAt: null,
        })
        expect(
          (await getAssignments({ reportIds: [reportId] })).assignments,
        ).toHaveLength(0)
      },
    )

    it('records explicit unassignment of a temporary assignment', async ({
      network,
      reportAssignment: {
        assignReport,
        unassignReport,
        listActivities,
        createReport,
      },
    }) => {
      const reportId = await createReport()
      await assignReport({ reportId })
      await unassignReport({ reportId })
      const { activities } = await listActivities({ reportId })
      expect(activities).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            activity: expect.objectContaining({
              $type: tools.ozone.report.defs.unassignmentActivity.$type,
            }),
            createdBy: network.ozone.moderatorAccnt.did,
            meta: expect.objectContaining({
              unassignedFrom: network.ozone.moderatorAccnt.did,
            }),
          }),
        ]),
      )
    })

    it('can query unassignments separately from notes and other activities', async ({
      network,
      reportAssignment: { assignReport, unassignReport, createReport },
    }) => {
      const agent = network.ozone.getAgent()
      const reportId = await createReport()
      await assignReport({ reportId, isPermanent: true })
      await agent.tools.ozone.report.createActivity(
        {
          reportId,
          activity: { $type: tools.ozone.report.defs.noteActivity.$type },
          internalNote: 'Assignment reviewed.',
        },
        {
          encoding: 'application/json',
          headers: await network.ozone.modHeaders(
            ids.ToolsOzoneReportCreateActivity,
            'admin',
          ),
        },
      )
      const assignment = await unassignReport({ reportId })
      const { data } = await agent.tools.ozone.report.queryActivities(
        { activityTypes: ['unassignmentActivity'] },
        {
          headers: await network.ozone.modHeaders(
            ids.ToolsOzoneReportQueryActivities,
            'admin',
          ),
        },
      )
      expect(data.activities.length).toBeGreaterThan(0)
      expect(
        data.activities.every((a) =>
          tools.ozone.report.defs.unassignmentActivity.$matches(a.activity),
        ),
      ).toBe(true)
      expect(data.activities.filter((a) => a.reportId === reportId)).toEqual([
        expect.objectContaining({
          activity: {
            $type: tools.ozone.report.defs.unassignmentActivity.$type,
            previousStatus: 'assigned',
            nextStatus: 'open',
          },
          internalNote: `Report unassigned from ${network.ozone.moderatorAccnt.did}.`,
          meta: {
            unassignedFrom: network.ozone.moderatorAccnt.did,
            nextStatus: 'open',
          },
          createdAt: assignment.endAt,
        }),
      ])
    })

    it('preserves the transition when the report later changes status', async ({
      network,
      reportAssignment: {
        assignReport,
        unassignReport,
        listActivities,
        createReport,
      },
    }) => {
      const agent = network.ozone.getAgent()
      const reportId = await createReport()
      await assignReport({ reportId, isPermanent: true })
      await unassignReport({ reportId })
      await agent.tools.ozone.report.createActivity(
        {
          reportId,
          activity: { $type: tools.ozone.report.defs.escalationActivity.$type },
        },
        {
          encoding: 'application/json',
          headers: await network.ozone.modHeaders(
            ids.ToolsOzoneReportCreateActivity,
            'admin',
          ),
        },
      )
      const { activities } = await listActivities({ reportId })
      const unassignment = activities.find((a) =>
        tools.ozone.report.defs.unassignmentActivity.$matches(a.activity),
      )
      expect(unassignment?.activity).toEqual({
        $type: tools.ozone.report.defs.unassignmentActivity.$type,
        previousStatus: 'assigned',
        nextStatus: 'open',
      })
    })

    it('can read older unassignment activities without status fields', async ({
      network,
      reportAssignment: {
        assignReport,
        unassignReport,
        listActivities,
        createReport,
      },
    }) => {
      const reportId = await createReport()
      await assignReport({ reportId, isPermanent: true })
      await unassignReport({ reportId })
      await network.ozone.ctx.db.db
        .updateTable('report_activity')
        .set({
          previousStatus: null,
          meta: { unassignedFrom: network.ozone.moderatorAccnt.did },
        })
        .where('reportId', '=', reportId)
        .where('activityType', '=', 'unassignmentActivity')
        .execute()
      const { activities } = await listActivities({ reportId })
      const unassignment = activities.find((a) =>
        tools.ozone.report.defs.unassignmentActivity.$matches(a.activity),
      )
      expect(unassignment).toMatchObject({
        activity: {
          $type: tools.ozone.report.defs.unassignmentActivity.$type,
        },
        internalNote: `Report unassigned from ${network.ozone.moderatorAccnt.did}.`,
        meta: { unassignedFrom: network.ozone.moderatorAccnt.did },
      })
      expect(unassignment?.activity).not.toHaveProperty('previousStatus')
      expect(unassignment?.activity).not.toHaveProperty('nextStatus')
    })

    it('rejects creating unassignment activity without unassigning the moderator', async ({
      network,
      reportAssignment: {
        assignReport,
        getAssignments,
        listActivities,
        createReport,
      },
    }) => {
      const agent = network.ozone.getAgent()
      const reportId = await createReport()
      await assignReport({ reportId, isPermanent: true })
      const before = await listActivities({ reportId })
      await expect(
        agent.tools.ozone.report.createActivity(
          {
            reportId,
            activity: {
              $type: tools.ozone.report.defs.unassignmentActivity.$type,
            },
          },
          {
            encoding: 'application/json',
            headers: await network.ozone.modHeaders(
              ids.ToolsOzoneReportCreateActivity,
              'admin',
            ),
          },
        ),
      ).rejects.toMatchObject({ error: 'InvalidActivityType' })
      expect(await listActivities({ reportId })).toEqual(before)
      const { assignments } = await getAssignments({ reportIds: [reportId] })
      expect(assignments).toHaveLength(1)
      expect(assignments[0].endAt).toBeUndefined()
    })

    it('does not record another activity when unassignment is retried', async ({
      reportAssignment: {
        assignReport,
        unassignReport,
        listActivities,
        createReport,
      },
    }) => {
      const reportId = await createReport()
      await assignReport({ reportId, isPermanent: true })
      await unassignReport({ reportId })
      const before = await listActivities({ reportId })
      await expect(unassignReport({ reportId })).rejects.toThrow(
        'Report is not assigned',
      )
      expect(await listActivities({ reportId })).toEqual(before)
    })

    it('records a single activity for concurrent unassignment requests', async ({
      reportAssignment: {
        assignReport,
        unassignReport,
        listActivities,
        createReport,
      },
    }) => {
      const reportId = await createReport()
      await assignReport({ reportId, isPermanent: true })
      const results = await Promise.allSettled([
        unassignReport({ reportId }),
        unassignReport({ reportId }),
      ])
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1)
      const { activities } = await listActivities({ reportId })
      expect(
        activities.filter(
          (a) =>
            a.activity.$type ===
            tools.ozone.report.defs.unassignmentActivity.$type,
        ),
      ).toHaveLength(1)
    })

    it.for([false, true])(
      'rolls back unassignment if its activity cannot be stored (withQueue=%s)',
      async (
        withQueue,
        {
          network,
          queueId,
          reportAssignment: {
            assignReport,
            unassignReport,
            getAssignments,
            listActivities,
            createReport,
          },
        },
      ) => {
        const reportId = await createReport()
        await assignReport({
          reportId,
          queueId: withQueue ? queueId : undefined,
          isPermanent: true,
        })
        const db = network.ozone.ctx.db.db
        const before = await listActivities({ reportId })
        await db.schema
          .alterTable('report_activity')
          .addCheckConstraint(
            'reject_unassignment_activity',
            sql`"reportId" <> ${sql.lit(reportId)} or "activityType" <> 'unassignmentActivity'`,
          )
          .execute()
        try {
          await expect(unassignReport({ reportId })).rejects.toThrow()
          const report = await db
            .selectFrom('report')
            .select(['status', 'assignedTo', 'assignedAt'])
            .where('id', '=', reportId)
            .executeTakeFirstOrThrow()
          expect(report.status).toBe('assigned')
          expect(report.assignedTo).toBe(network.ozone.moderatorAccnt.did)
          expect(report.assignedAt).not.toBeNull()
          const { assignments } = await getAssignments({
            reportIds: [reportId],
          })
          expect(assignments).toHaveLength(1)
          expect(assignments[0].endAt).toBeUndefined()
          expect(await listActivities({ reportId })).toEqual(before)
        } finally {
          await db.schema
            .alterTable('report_activity')
            .dropConstraint('reject_unassignment_activity')
            .execute()
        }
      },
    )
  })

  describe('unassign returns report to queue', () => {
    it('flips status from assigned back to queued and logs queueActivity', async ({
      network,
      queueId,
      reportAssignment: {
        assignReport,
        unassignReport,
        listActivities,
        createReport,
      },
    }) => {
      const reportId = await createReport()
      await assignReport({ reportId, queueId, isPermanent: true }, 'moderator')
      expect(await getReportStatus(network, reportId)).toBe('assigned')

      await unassignReport({ reportId }, 'moderator')
      expect(await getReportStatus(network, reportId)).toBe('queued')

      const { activities } = await listActivities({ reportId })
      const queueActivity = activities.find(
        (a) => a.activity.$type === 'tools.ozone.report.defs#queueActivity',
      )
      expect(queueActivity).toBeDefined()
      if ('previousStatus' in queueActivity!.activity) {
        expect(queueActivity!.activity.previousStatus).toBe('assigned')
      }
      expect(queueActivity!.createdBy).toBe(network.ozone.moderatorAccnt.did)
      expect(queueActivity!.isAutomated).toBe(false)
    })

    it('flips status from assigned back to open when assignment had no queueId', async ({
      network,
      reportAssignment: {
        assignReport,
        unassignReport,
        listActivities,
        createReport,
      },
    }) => {
      const reportId = await createReport()
      await assignReport({ reportId, isPermanent: true }, 'moderator')
      expect(await getReportStatus(network, reportId)).toBe('assigned')

      await unassignReport({ reportId }, 'moderator')
      // No queueId on the assignment, so the report goes back to 'open'.
      expect(await getReportStatus(network, reportId)).toBe('open')

      const { activities } = await listActivities({ reportId })
      const queueActivity = activities.find(
        (a) => a.activity.$type === 'tools.ozone.report.defs#queueActivity',
      )
      expect(queueActivity).toBeUndefined()
    })
  })
})
