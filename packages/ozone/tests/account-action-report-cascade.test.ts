import { sql } from 'kysely'
import { describe, expect } from 'vitest'
import {
  ComAtprotoModerationDefs,
  ComAtprotoRepoStrongRef,
  ToolsOzoneModerationDefs,
  ids,
} from '@atproto/api'
import { usersTest } from './_fixtures.js'
import { createReports, reportForEvent, reportsForEvents } from './_inbox.js'

const it = usersTest.extend('cascade', { scope: 'file' }, ({ network, sc }) => {
  const mod = network.ozone.getModClient()
  let fixtureNumber = 0

  const headers = async (nsid: string) => ({
    headers: await network.ozone.modHeaders(nsid, 'admin'),
  })

  async function fixture() {
    const name = `accountcascade${++fixtureNumber}`
    const { did } = await sc.createAccount(name, {
      handle: `${name}.test`,
      email: `${name}@example.com`,
      password: 'password',
    })
    const post = await sc.post(did, 'Example post')
    const otherPost = await sc.post(did, 'Another post')
    return {
      did,
      account: { $type: 'com.atproto.admin.defs#repoRef' as const, did },
      record: {
        $type: 'com.atproto.repo.strongRef' as const,
        uri: post.ref.uriStr,
        cid: post.ref.cidStr,
      },
      otherRecord: {
        $type: 'com.atproto.repo.strongRef' as const,
        uri: otherPost.ref.uriStr,
        cid: otherPost.ref.cidStr,
      },
      message: {
        $type: 'chat.bsky.convo.defs#messageRef',
        did,
        convoId: 'cascade-conversation',
        messageId: 'cascade-message',
      },
      conversation: {
        $type: 'chat.bsky.convo.defs#convoRef',
        did,
        convoId: 'cascade-conversation',
      },
    }
  }

  async function report(
    subject: Awaited<ReturnType<typeof fixture>>[
      'account' | 'record' | 'message' | 'conversation'],
    reasonType = ComAtprotoModerationDefs.REASONSPAM,
  ) {
    const event = await sc.createReport({
      subject,
      reasonType,
      reportedBy: sc.dids.carol,
    })
    await network.processAll()
    const key =
      'uri' in subject
        ? subject.uri
        : 'messageId' in subject
          ? `at://${subject.did}/chat.bsky.convo.message/${subject.messageId}`
          : 'convoId' in subject
            ? `at://${subject.did}/chat.bsky.convo/${subject.convoId}`
            : subject.did
    return {
      eventId: event.id,
      key,
      row: await reportForEvent(mod, event.id, key),
    }
  }

  async function activities(reportId: number) {
    return (
      await mod.agent.tools.ozone.report.listActivities(
        { reportId },
        await headers(ids.ToolsOzoneReportListActivities),
      )
    ).data.activities
  }

  return { headers, fixture, report, activities }
})

describe('account action report cascade', () => {
  it('links eligible account and owned reports to the takedown, preserving active reviews', async ({
    network,
    cascade: { headers, fixture, report, activities },
  }) => {
    const mod = network.ozone.getModClient()
    const f = await fixture()
    const other = await fixture()
    const account = await report(f.account)
    const record = await report(f.record, ComAtprotoModerationDefs.REASONOTHER)
    const message = await report(f.message)
    const conversation = await report(f.conversation)
    const assigned = await report(f.otherRecord)
    const escalated = await report(
      f.otherRecord,
      ComAtprotoModerationDefs.REASONOTHER,
    )
    const unrelated = await report(other.account)

    await mod.agent.tools.ozone.report.assignModerator(
      {
        reportId: assigned.row.id,
        did: network.ozone.moderatorAccnt.did,
        isPermanent: true,
      },
      await headers(ids.ToolsOzoneReportAssignModerator),
    )
    await mod.agent.tools.ozone.report.createActivity(
      {
        reportId: escalated.row.id,
        activity: { $type: 'tools.ozone.report.defs#escalationActivity' },
      },
      await headers(ids.ToolsOzoneReportCreateActivity),
    )
    const action = await mod.emitEvent({
      subject: f.account,
      event: {
        $type: 'tools.ozone.moderation.defs#modEventTakedown',
        acknowledgeAccountSubjects: true,
      },
      reportAction: {
        types: [ComAtprotoModerationDefs.REASONSPAM],
        isAutomated: true,
      },
      modTool: { name: 'test-automation', meta: { rules: 'test-rule' } },
    })

    for (const item of [account, record, message, conversation]) {
      const result = await reportForEvent(mod, item.eventId, item.key)
      expect(result.status).toBe('closed')
      expect(result.actionEventIds).toEqual([action.id])
      expect(await activities(item.row.id)).toContainEqual(
        expect.objectContaining({
          activity: expect.objectContaining({
            $type: 'tools.ozone.report.defs#closeActivity',
          }),
          isAutomated: true,
          meta: expect.objectContaining({
            resolution: 'linked',
            actionEventId: action.id,
            rules: 'test-rule',
          }),
        }),
      )
    }
    for (const [item, status] of [
      [assigned, 'assigned'],
      [escalated, 'escalated'],
      [unrelated, 'open'],
    ] as const) {
      const result = await reportForEvent(mod, item.eventId, item.key)
      expect(result.status).toBe(status)
      expect(result.actionEventIds).toBeNull()
    }
    const { subjectStatuses } = await mod.queryStatuses({
      subject: f.did,
      includeAllUserRecords: true,
    })
    const legacyStatus = subjectStatuses.find(
      (status) =>
        ComAtprotoRepoStrongRef.isMain(status.subject) &&
        status.subject.uri === f.otherRecord.uri,
    )
    expect(legacyStatus?.reviewState).toBe(
      ToolsOzoneModerationDefs.REVIEWCLOSED,
    )
    for (const subject of [f.record.uri, f.otherRecord.uri]) {
      const { events } = await mod.queryEvents({
        subject,
        types: ['tools.ozone.moderation.defs#modEventAcknowledge'],
      })
      expect(events).toHaveLength(1)
      expect(events[0].event).toMatchObject({
        comment: expect.stringContaining(`Account Event ID: ${action.id}`),
      })
    }
  })

  it('links the account acknowledgement to owned reports only when requested', async ({
    network,
    cascade: { fixture, report },
  }) => {
    const mod = network.ozone.getModClient()
    const f = await fixture()
    const record = await report(f.record)
    await mod.emitEvent({
      subject: f.account,
      event: { $type: 'tools.ozone.moderation.defs#modEventAcknowledge' },
    })
    expect((await reportForEvent(mod, record.eventId, record.key)).status).toBe(
      'open',
    )

    const action = await mod.emitEvent({
      subject: f.account,
      event: {
        $type: 'tools.ozone.moderation.defs#modEventAcknowledge',
        acknowledgeAccountSubjects: true,
      },
    })
    const result = await reportForEvent(mod, record.eventId, record.key)
    expect(result.status).toBe('closed')
    expect(result.actionEventIds).toEqual([action.id])
    const { events } = await mod.queryEvents({
      subject: f.record.uri,
      types: ['tools.ozone.moderation.defs#modEventAcknowledge'],
    })
    expect(events).toHaveLength(1)
    expect(events[0].event).toMatchObject({
      comment: expect.stringContaining(`Account Event ID: ${action.id}`),
    })
  })

  it.for([false, true])(
    'honors acknowledgeAccountSubjects=%s when a scheduled takedown executes',
    async (
      acknowledgeAccountSubjects,
      { network, sc, cascade: { headers, fixture, activities } },
    ) => {
      const mod = network.ozone.getModClient()
      const f = await fixture()
      const unrelated = await fixture()
      const [account, record, assigned, escalated, other] = await createReports(
        network,
        sc,
        [
          f.account,
          f.record,
          f.otherRecord,
          f.otherRecord,
          unrelated.account,
        ].map((subject, index) => ({
          subject,
          reasonType:
            index === 3
              ? ComAtprotoModerationDefs.REASONOTHER
              : ComAtprotoModerationDefs.REASONSPAM,
          reportedBy: sc.dids.carol,
        })),
      )
      await mod.agent.tools.ozone.report.assignModerator(
        {
          reportId: assigned.id,
          did: network.ozone.moderatorAccnt.did,
          isPermanent: true,
        },
        await headers(ids.ToolsOzoneReportAssignModerator),
      )
      await mod.agent.tools.ozone.report.createActivity(
        {
          reportId: escalated.id,
          activity: { $type: 'tools.ozone.report.defs#escalationActivity' },
        },
        await headers(ids.ToolsOzoneReportCreateActivity),
      )
      const { data } = await mod.agent.tools.ozone.moderation.scheduleAction(
        {
          action: {
            $type: 'tools.ozone.moderation.scheduleAction#takedown',
            acknowledgeAccountSubjects,
          },
          subjects: [f.did],
          createdBy: 'did:example:admin',
          scheduling: { executeAt: new Date(Date.now() - 1000).toISOString() },
          modTool: { name: 'test-automation' },
        },
        await headers(ids.ToolsOzoneModerationScheduleAction),
      )
      expect(data.succeeded).toEqual([f.did])

      const owned = [account, record, assigned, escalated].map(
        ({ eventId }) => ({
          eventId,
          did: f.did,
        }),
      )
      const before = await reportsForEvents(mod, owned)
      expect(before.map(({ status }) => status)).toEqual([
        account.status,
        record.status,
        'assigned',
        'escalated',
      ])

      await network.ozone.daemon.ctx.scheduledActionProcessor.findAndExecuteScheduledActions()
      const { events } = await mod.queryEvents({
        subject: f.did,
        types: ['tools.ozone.moderation.defs#modEventTakedown'],
      })
      expect(events).toHaveLength(1)
      const [takedown] = events
      const after = await reportsForEvents(mod, owned)
      expect(after.map(({ status }) => status)).toEqual([
        acknowledgeAccountSubjects ? 'closed' : account.status,
        acknowledgeAccountSubjects ? 'closed' : record.status,
        'assigned',
        'escalated',
      ])
      for (const item of after) {
        if (item.status !== 'closed') {
          expect(item.actionEventIds).toBeNull()
          continue
        }
        expect(item.actionEventIds).toEqual([takedown.id])
        expect(await activities(item.id)).toContainEqual(
          expect.objectContaining({
            activity: expect.objectContaining({
              $type: 'tools.ozone.report.defs#closeActivity',
            }),
            isAutomated: true,
            meta: expect.objectContaining({
              resolution: 'linked',
              actionEventId: takedown.id,
              source: 'test-automation',
            }),
          }),
        )
      }
      expect(
        await reportForEvent(mod, other.eventId, unrelated.did),
      ).toMatchObject({
        status: other.status,
        actionEventIds: null,
      })

      const { events: recordEvents } = await mod.queryEvents({
        subject: f.record.uri,
        types: ['tools.ozone.moderation.defs#modEventAcknowledge'],
      })
      expect(recordEvents.map(({ event }) => event)).toEqual(
        acknowledgeAccountSubjects
          ? [
              expect.objectContaining({
                comment: expect.stringContaining(
                  `Account Event ID: ${takedown.id}`,
                ),
              }),
            ]
          : [],
      )
    },
  )

  it('executes other takedowns while a report without a queue is locked', async ({
    network,
    sc,
    cascade: { headers, fixture },
  }) => {
    const mod = network.ozone.getModClient()
    const blocked = await fixture()
    const other = await fixture()
    const [report] = await createReports(network, sc, [
      {
        subject: blocked.record,
        reasonType: ComAtprotoModerationDefs.REASONSPAM,
        reportedBy: sc.dids.carol,
      },
    ])
    expect(report).toMatchObject({ status: 'open', queueId: -1 })

    const subjects = [blocked.did, other.did]
    const { data } = await mod.agent.tools.ozone.moderation.scheduleAction(
      {
        action: {
          $type: 'tools.ozone.moderation.scheduleAction#takedown',
          acknowledgeAccountSubjects: true,
        },
        subjects,
        createdBy: 'did:example:admin',
        scheduling: { executeAt: new Date(Date.now() - 1000).toISOString() },
      },
      await headers(ids.ToolsOzoneModerationScheduleAction),
    )
    expect(data.succeeded).toEqual(subjects)

    const getActions = async () =>
      (
        await mod.agent.tools.ozone.moderation.listScheduledActions(
          { subjects, statuses: ['pending', 'failed', 'executed'] },
          await headers(ids.ToolsOzoneModerationListScheduledActions),
        )
      ).data.actions
    const processor = network.ozone.daemon.ctx.scheduledActionProcessor
    await network.ozone.ctx.db.transaction(async (locker) => {
      // Release the test lock if a regression makes the poll wait indefinitely.
      await sql`set local idle_in_transaction_session_timeout = '10s'`.execute(
        locker.db,
      )
      await locker.db
        .selectFrom('report')
        .select('id')
        .where('id', '=', report.id)
        .forUpdate()
        .executeTakeFirstOrThrow()

      await processor.findAndExecuteScheduledActions()

      expect(await getActions()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ did: blocked.did, status: 'pending' }),
          expect.objectContaining({ did: other.did, status: 'executed' }),
        ]),
      )
      expect(
        await reportForEvent(mod, report.eventId, blocked.record.uri),
      ).toMatchObject({ status: 'open', actionEventIds: null })
    })

    await processor.findAndExecuteScheduledActions()

    const { events } = await mod.queryEvents({
      subject: blocked.did,
      types: ['tools.ozone.moderation.defs#modEventTakedown'],
    })
    expect(events).toHaveLength(1)
    const action = (await getActions()).find(({ did }) => did === blocked.did)
    expect(action).toMatchObject({
      status: 'executed',
      executionEventId: events[0].id,
    })
    expect(
      await reportForEvent(mod, report.eventId, blocked.record.uri),
    ).toMatchObject({
      status: 'closed',
      actionEventIds: [events[0].id],
    })
  })
})
