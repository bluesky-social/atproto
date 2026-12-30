import { expect } from 'vitest'
import { ids } from '@atproto/api'
import { AtUri } from '@atproto/syntax'
import { com, tools } from '../src/lexicons/index.js'
import { closeReportsTest } from './_close-reports.js'

const it = closeReportsTest().extend(
  'closeReport',
  { scope: 'file' },
  ({ network, closing: { agent, modHeaders } }) =>
    async (
      input: {
        reportId: number
        actionEventId?: number
        overrideActiveReview?: boolean
      },
      role: 'admin' | 'triage' = 'admin',
    ) => {
      const lxm = tools.ozone.report.closeReport.$lxm
      const { data } = await agent.tools.ozone.report.closeReport(input, {
        headers:
          role === 'admin'
            ? await modHeaders(lxm)
            : await network.ozone.modHeaders(lxm, role),
      })
      return data
    },
)

it.for([
  { subject: 'account', actionSubject: 'account', outcome: 'actionTaken' },
  { subject: 'record', actionSubject: 'account', outcome: 'actionTaken' },
  { subject: 'record', actionSubject: 'record', outcome: 'actionTaken' },
  { subject: 'account', actionSubject: null, outcome: 'noAction' },
] as const)(
  'closes one $subject report as $outcome with action scope $actionSubject',
  async (
    { subject, actionSubject, outcome },
    {
      network,
      closeReport,
      closing: { fixture, reports, detail, inbox, listActivities, reopen },
    },
  ) => {
    const subjects = await fixture()
    const action =
      actionSubject &&
      (await network.ozone.getModClient().emitEvent({
        subject: subjects[actionSubject],
        event: tools.ozone.moderation.defs.modEventTakedown.$build({}),
      }))
    const [target, neighbor] = await reports([
      subjects[subject],
      subjects[subject],
    ])
    const input = {
      reportId: target.id,
      actionEventId: action?.id,
    }

    expect(await Promise.all([closeReport(input), closeReport(input)])).toEqual(
      expect.arrayContaining([{ closed: true }, { closed: false }]),
    )
    const closed = await detail(target.id)
    expect(closed.status).toBe('closed')
    expect(closed.actionEventIds ?? []).toEqual(action ? [action.id] : [])
    expect((await inbox(target.id)).resolution?.outcome).toBe(outcome)
    expect((await detail(neighbor.id)).status).toBe('open')
    expect(
      (await listActivities(target.id)).filter(
        (row) =>
          row.activity.$type === tools.ozone.report.defs.closeActivity.$type,
      ),
    ).toHaveLength(1)

    await reopen(target.id)
    expect(await closeReport(input)).toEqual({ closed: true })
    expect((await detail(target.id)).status).toBe('closed')
  },
)

it('links a takedown on a newer version of the reported record', async ({
  network,
  sc,
  closeReport,
  closing: { fixture, report, detail },
}) => {
  const { did, record } = await fixture()
  const target = await report(record)
  const { data } = await sc.agent.com.atproto.repo.putRecord(
    {
      repo: did,
      collection: ids.AppBskyFeedPost,
      rkey: new AtUri(record.uri).rkey,
      swapRecord: record.cid,
      record: {
        $type: ids.AppBskyFeedPost,
        text: 'Edited example post',
        createdAt: new Date().toISOString(),
      },
    },
    { headers: sc.getHeaders(did), encoding: 'application/json' },
  )
  expect(data.uri).toBe(record.uri)
  expect(data.cid).not.toBe(record.cid)
  await network.processAll()

  const action = await network.ozone.getModClient().emitEvent({
    subject: com.atproto.repo.strongRef.$build({
      uri: record.uri,
      cid: data.cid,
    }),
    event: tools.ozone.moderation.defs.modEventTakedown.$build({}),
  })
  expect(
    await closeReport({ reportId: target.id, actionEventId: action.id }),
  ).toEqual({ closed: true })
  expect((await detail(target.id)).actionEventIds).toEqual([action.id])
})

it('rejects unrelated actions and No action acknowledgments', async ({
  network,
  closeReport,
  closing: { fixture, report, snapshotReports, expectUnchanged },
}) => {
  const { account } = await fixture()
  const foreign = await fixture()
  const target = await report(account)
  const before = await snapshotReports([target])
  const moderator = network.ozone.getModClient()
  const unrelated = await moderator.emitEvent({
    subject: foreign.account,
    event: tools.ozone.moderation.defs.modEventTakedown.$build({}),
  })
  const acknowledgement = await moderator.emitEvent({
    subject: account,
    event: tools.ozone.moderation.defs.modEventAcknowledge.$build({}),
  })

  for (const actionEventId of [unrelated.id, acknowledgement.id]) {
    await expect(
      closeReport({ reportId: target.id, actionEventId }),
    ).rejects.toMatchObject({
      error: 'InvalidActionEvent',
    })
  }
  await expectUnchanged(before)
})

it.for([false, true])(
  'preserves active reviews unless overridden with action linkage set to %s',
  async (
    linkAction,
    {
      network,
      closeReport,
      closing: {
        agent,
        modHeaders,
        fixture,
        reports,
        setStatus,
        snapshotReports,
        expectUnchanged,
      },
    },
  ) => {
    const { account } = await fixture()
    const action = linkAction
      ? await network.ozone.getModClient().emitEvent({
          subject: account,
          event: tools.ozone.moderation.defs.modEventTakedown.$build({}),
        })
      : undefined
    const [assigned, escalated, queued, temporary] = await reports([
      account,
      account,
      account,
      account,
    ])
    await setStatus(assigned.id, 'assigned')
    await setStatus(escalated.id, 'escalated')
    await setStatus(queued.id, 'assigned')
    await setStatus(queued.id, 'queued')
    await agent.tools.ozone.report.assignModerator(
      { reportId: temporary.id },
      { headers: await modHeaders(ids.ToolsOzoneReportAssignModerator) },
    )
    const protectedReports = [assigned, escalated, queued]
    const before = await snapshotReports(protectedReports)
    for (const report of protectedReports) {
      expect(
        await closeReport({ reportId: report.id, actionEventId: action?.id }),
      ).toEqual({ closed: false })
    }
    await expectUnchanged(before)
    for (const report of protectedReports) {
      expect(
        await closeReport({
          reportId: report.id,
          actionEventId: action?.id,
          overrideActiveReview: true,
        }),
      ).toEqual({ closed: true })
    }
    expect(
      await closeReport({ reportId: temporary.id, actionEventId: action?.id }),
    ).toEqual({ closed: true })
  },
)

it('requires access to the report queue', async ({
  closeReport,
  closing: { agent, modHeaders, fixture, report, detail },
}) => {
  const { data } = await agent.tools.ozone.queue.createQueue(
    {
      name: 'Restricted report closure',
      subjectTypes: ['account'],
      reportTypes: [com.atproto.moderation.defs.ReasonSpam],
      strictAccess: true,
    },
    { headers: await modHeaders(ids.ToolsOzoneQueueCreateQueue) },
  )
  const { account } = await fixture()
  const target = await report(account)
  const before = await detail(target.id)
  expect(before.queue?.id).toBe(data.queue.id)

  await expect(
    closeReport({ reportId: target.id, overrideActiveReview: true }, 'triage'),
  ).rejects.toMatchObject({ error: 'ReportNotFound' })
  expect(await detail(target.id)).toEqual(before)
  expect(await closeReport({ reportId: target.id })).toEqual({ closed: true })
})
