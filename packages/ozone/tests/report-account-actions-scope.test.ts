import { beforeAll, describe, expect, it } from 'vitest'
import { ids } from '@atproto/api'
import type { ModeratorClient, TestNetwork } from '@atproto/dev-env'
import { com, tools } from '../src/lexicons/index.js'
import {
  type ReportSubjectTypes,
  label,
  setupAccountActions,
  takedown,
} from './_account-actions.js'
import type { ReportRow, ReportSubject } from './_inbox.js'

describe('report linkage scope between accounts and content', () => {
  const t = setupAccountActions('ozone_report_account_actions_scope')
  const { fixture, reports, detail, snapshots } = t
  let mod: ModeratorClient
  let network: TestNetwork

  beforeAll(() => {
    mod = t.mod
    network = t.network
  })

  it.each<{ subjectTypes: ReportSubjectTypes }>([
    { subjectTypes: ['account'] },
    { subjectTypes: ['record'] },
    { subjectTypes: ['message'] },
    { subjectTypes: ['conversation'] },
    { subjectTypes: ['record', 'message'] },
  ])(
    'closes matching report types on the account and owned $subjectTypes subjects',
    async ({ subjectTypes }) => {
      const f = await fixture()
      const other = await fixture()
      const candidates: [ReportSubjectTypes[number], ReportSubject][] = [
        ['account', f.account],
        ['record', f.records[0]],
        ['record', f.records[1]],
        ['message', f.message],
        ['conversation', f.conversation],
      ]
      const selectedSubject = candidates.find(([kind]) =>
        subjectTypes.includes(kind),
      )![1]
      const created = await reports([
        ...candidates.map(([, subject]) => subject),
        ...[f.account, selectedSubject].map((subject) => ({
          subject,
          reasonType: com.atproto.moderation.defs.ReasonRude,
        })),
        other.account,
        other.records[0],
        other.message,
        other.conversation,
      ])
      const selected: ReportRow[] = []
      const untouched: ReportRow[] = []
      for (const [i, [kind]] of candidates.entries()) {
        const matching = kind === 'account' || subjectTypes.includes(kind)
        ;(matching ? selected : untouched).push(created[i])
      }
      untouched.push(...created.slice(candidates.length))
      const before = await snapshots(untouched)
      const event = await mod.emitEvent({
        subject: f.account,
        event: takedown(),
        reportAction: {
          subjectTypes,
          types: [com.atproto.moderation.defs.ReasonSpam],
        },
      })
      for (const r of selected) {
        expect(await detail(r.id)).toMatchObject({
          status: 'closed',
          actionEventIds: [event.id],
        })
      }
      expect(await snapshots(untouched)).toEqual(before)
    },
  )

  it.each([
    { selector: 'types', targeting: 'subjects' },
    { selector: 'all', targeting: 'subjects' },
    { selector: 'types', targeting: 'subjectTypes' },
    { selector: 'all', targeting: 'subjectTypes' },
  ])(
    'protects active reviews for $selector with $targeting and permits explicit account IDs',
    async ({ selector, targeting }) => {
      const f = await fixture()
      const protectedReports: ReportRow[] = []
      const selected: ReportRow[] = []
      const created = await reports(
        [f.account, f.records[0]].flatMap((subject) => [
          subject,
          subject,
          subject,
          subject,
        ]),
      )
      for (let i = 0; i < created.length; i += 4) {
        const [open, assigned, escalated, active] = created.slice(i, i + 4)
        selected.push(open)
        await mod.agent.tools.ozone.report.assignModerator(
          {
            reportId: assigned.id,
            did: network.ozone.moderatorAccnt.did,
            isPermanent: true,
          },
          {
            headers: await network.ozone.modHeaders(
              ids.ToolsOzoneReportAssignModerator,
              'admin',
            ),
          },
        )
        protectedReports.push(assigned)
        await mod.agent.tools.ozone.report.createActivity(
          {
            reportId: escalated.id,
            activity: tools.ozone.report.defs.escalationActivity.$build({}),
          },
          {
            headers: await network.ozone.modHeaders(
              ids.ToolsOzoneReportCreateActivity,
            ),
          },
        )
        protectedReports.push(escalated)
        await mod.agent.tools.ozone.report.assignModerator(
          { reportId: active.id, isPermanent: true },
          {
            headers: await network.ozone.modHeaders(
              ids.ToolsOzoneReportAssignModerator,
            ),
          },
        )
        await mod.agent.tools.ozone.report.createActivity(
          {
            reportId: active.id,
            activity: tools.ozone.report.defs.queueActivity.$build({}),
          },
          {
            headers: await network.ozone.modHeaders(
              ids.ToolsOzoneReportCreateActivity,
            ),
          },
        )
        protectedReports.push(active)
      }
      const explicit = protectedReports.shift()!
      const before = await Promise.all(
        protectedReports.map((r) => detail(r.id)),
      )
      const expansion: tools.ozone.moderation.emitEvent.ReportAction =
        targeting === 'subjectTypes'
          ? { subjectTypes: ['record'] }
          : { subjects: [f.records[0]] }
      const event = await mod.emitEvent({
        subject: f.account,
        event: label(),
        reportAction: {
          ...expansion,
          ids: [explicit.id],
          ...(selector === 'all'
            ? { all: true }
            : { types: [com.atproto.moderation.defs.ReasonSpam] }),
        },
      })
      for (const r of [...selected, explicit]) {
        expect(await detail(r.id)).toMatchObject({
          status: 'closed',
          actionEventIds: [event.id],
        })
      }
      expect(
        await Promise.all(protectedReports.map((r) => detail(r.id))),
      ).toEqual(before)
    },
  )

  it.each(['owned', 'foreign', 'subjectTypes'] as const)(
    'lets allOwned override %s targeting',
    async (kind) => {
      const f = await fixture()
      const other = await fixture()
      const created = await reports([
        f.account,
        ...f.records,
        f.message,
        f.conversation,
        other.account,
        ...other.records,
        other.message,
        other.conversation,
      ])
      const selected = created.slice(0, 5)
      const untouched = created.slice(5)
      const before = await snapshots(untouched)
      const targets = kind === 'owned' ? f : other
      const event = await mod.emitEvent({
        subject: f.account,
        event: label(),
        reportAction: {
          allOwned: true,
          ...(kind === 'subjectTypes'
            ? { subjectTypes: ['message'] as ReportSubjectTypes }
            : {
                subjects: [
                  targets.account,
                  targets.records[0],
                  targets.message,
                  targets.conversation,
                ],
              }),
        },
      })
      for (const r of selected) {
        expect(await detail(r.id)).toMatchObject({
          status: 'closed',
          actionEventIds: [event.id],
        })
      }
      expect(await snapshots(untouched)).toEqual(before)
    },
  )
})
