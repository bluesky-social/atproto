import { describe, expect } from 'vitest'
import {
  ComAtprotoModerationDefs,
  ToolsOzoneModerationDefs,
  type ToolsOzoneReportAssignModerator,
  type ToolsOzoneReportUnassignModerator,
  ids,
} from '@atproto/api'
import { type TestNetwork, postsSeed } from '@atproto/dev-env'
import { networkTest } from '@atproto/dev-infra/fixtures'
import { toDatetimeString } from '@atproto/lex'
import { AtUri } from '@atproto/syntax'

const assignReport = async (
  network: TestNetwork,
  input: ToolsOzoneReportAssignModerator.InputSchema,
  callerRole: 'admin' | 'moderator' | 'triage' = 'admin',
) => {
  const agent = network.ozone.getAgent()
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
  network: TestNetwork,
  input: ToolsOzoneReportUnassignModerator.InputSchema,
  callerRole: 'admin' | 'moderator' | 'triage' = 'admin',
) => {
  const agent = network.ozone.getAgent()
  const { data } = await agent.tools.ozone.report.unassignModerator(input, {
    encoding: 'application/json',
    headers: await network.ozone.modHeaders(
      ids.ToolsOzoneReportUnassignModerator,
      callerRole,
    ),
  })
  return data
}

// @NOTE auto: the first tests count the reports the seed creates.
const it = networkTest
  .extend('sc', { scope: 'file', auto: true }, async ({ network }) => {
    const sc = network.getSeedClient()
    await postsSeed(sc)
    await network.processAll()
    const bobsAccount = {
      $type: 'com.atproto.admin.defs#repoRef',
      did: sc.dids.bob,
    }
    const alicesAccount = {
      $type: 'com.atproto.admin.defs#repoRef',
      did: sc.dids.alice,
    }
    const bobsPost = {
      $type: 'com.atproto.repo.strongRef',
      uri: sc.posts[sc.dids.bob][0].ref.uriStr,
      cid: sc.posts[sc.dids.bob][0].ref.cidStr,
    }
    const alicesPost = {
      $type: 'com.atproto.repo.strongRef',
      uri: sc.posts[sc.dids.alice][1].ref.uriStr,
      cid: sc.posts[sc.dids.alice][1].ref.cidStr,
    }

    // Create various reports
    for (let i = 0; i < 3; i++) {
      await sc.createReport({
        reasonType:
          i % 2
            ? ComAtprotoModerationDefs.REASONSPAM
            : ComAtprotoModerationDefs.REASONMISLEADING,
        reason: `Report ${i} on bob's account`,
        subject: bobsAccount,
        reportedBy: sc.dids.alice,
      })
    }

    for (let i = 0; i < 2; i++) {
      await sc.createReport({
        reasonType: ComAtprotoModerationDefs.REASONSPAM,
        reason: `Report ${i} on alice's account`,
        subject: alicesAccount,
        reportedBy: sc.dids.bob,
      })
    }

    await sc.createReport({
      reasonType: ComAtprotoModerationDefs.REASONSPAM,
      reason: "Report on bob's post",
      subject: bobsPost,
      reportedBy: sc.dids.alice,
    })

    await sc.createReport({
      reasonType: ComAtprotoModerationDefs.REASONMISLEADING,
      reason: "Report on alice's post",
      subject: alicesPost,
      reportedBy: sc.dids.bob,
    })
    return sc
  })
  // Reports on a conversation and a message of carol's, and on her account.
  .extend('chatReports', { scope: 'file' }, async ({ network, sc }) => {
    const convoId = 'query-reports-convo-1'
    const messageId = 'query-reports-message-1'

    await sc.createReport({
      reasonType: ComAtprotoModerationDefs.REASONSPAM,
      reason: 'Report on a conversation',
      subject: {
        $type: 'chat.bsky.convo.defs#convoRef',
        did: sc.dids.carol,
        convoId,
      },
      reportedBy: sc.dids.alice,
    })
    await sc.createReport({
      reasonType: ComAtprotoModerationDefs.REASONSPAM,
      reason: 'Report on a message',
      subject: {
        $type: 'chat.bsky.convo.defs#messageRef',
        did: sc.dids.carol,
        convoId,
        messageId,
      },
      reportedBy: sc.dids.alice,
    })
    // Give carol an account-level subject status, distinct from the
    // convo-keyed status rows created by the chat reports above.
    await sc.createReport({
      reasonType: ComAtprotoModerationDefs.REASONSPAM,
      reason: "Report on carol's account",
      subject: {
        $type: 'com.atproto.admin.defs#repoRef',
        did: sc.dids.carol,
      },
      reportedBy: sc.dids.alice,
    })
    // @NOTE Flush queue assignment before querying routed reports.
    await network.processAll()

    return { convoId, messageId }
  })
  // A report by a muted reporter, and one on a muted subject.
  .extend('mutedReports', { scope: 'file' }, async ({ network, sc }) => {
    const modClient = network.ozone.getModClient()
    // Mute carol as a reporter, then have carol file a report
    await modClient.emitEvent({
      event: {
        $type: 'tools.ozone.moderation.defs#modEventMuteReporter',
        durationInHours: 24,
      },
      subject: {
        $type: 'com.atproto.admin.defs#repoRef',
        did: sc.dids.carol,
      },
    })

    await sc.createReport({
      reportedBy: sc.dids.carol,
      reasonType: ComAtprotoModerationDefs.REASONMISLEADING,
      reason: 'muted reporter report',
      subject: {
        $type: 'com.atproto.admin.defs#repoRef',
        did: sc.dids.bob,
      },
    })

    // @NOTE Flush queue assignment before querying routed reports.
    await network.processAll()

    // Find the report we just created (most recent)
    const allReports = await modClient.queryReports({
      status: 'open',
      isMuted: true,
    })
    const mutedReporterReportId = allReports.reports[0].id

    // Unmute carol so it doesn't affect other tests
    await modClient.emitEvent({
      event: {
        $type: 'tools.ozone.moderation.defs#modEventUnmuteReporter',
      },
      subject: {
        $type: 'com.atproto.admin.defs#repoRef',
        did: sc.dids.carol,
      },
    })

    // Mute alice as a subject, then have bob report alice
    await modClient.emitEvent({
      event: {
        $type: 'tools.ozone.moderation.defs#modEventMute',
        durationInHours: 24,
      },
      subject: {
        $type: 'com.atproto.admin.defs#repoRef',
        did: sc.dids.alice,
      },
    })

    await sc.createReport({
      reportedBy: sc.dids.bob,
      reasonType: ComAtprotoModerationDefs.REASONSPAM,
      reason: 'muted subject report',
      subject: {
        $type: 'com.atproto.admin.defs#repoRef',
        did: sc.dids.alice,
      },
    })

    // @NOTE Flush queue assignment before querying routed reports.
    await network.processAll()

    // Find the muted subject report
    const mutedReports = await modClient.queryReports({
      status: 'open',
      isMuted: true,
    })
    const mutedSubjectReportId = mutedReports.reports[0].id

    return { mutedReporterReportId, mutedSubjectReportId }
  })
  // The first two open, unmuted reports, assigned for good to the admin.
  .extend('assignedReportIds', { scope: 'file' }, async ({ network }) => {
    const modClient = network.ozone.getModClient()
    // Get all current non-muted reports and permanently assign the first 2
    // The admin caller's own DID is used as the assignee (not the ozone service DID)
    const allReports = await modClient.queryReports({
      status: 'open',
      isMuted: false,
    })
    const assignedReportIds = allReports.reports.slice(0, 2).map((r) => r.id)

    for (const reportId of assignedReportIds) {
      await assignReport(network, { reportId, isPermanent: true })
    }

    return assignedReportIds
  })

describe('query-reports', () => {
  it.beforeEach(async ({ network }) => {
    await network.processAll()
  })

  describe('queryReports', () => {
    it('returns all open reports when only status is provided', async ({
      network,
    }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({ status: 'open' })

      // We created 7 reports total (3 on bob's account, 2 on alice's account, 1 on bob's post, 1 on alice's post)
      expect(response.reports.length).toBe(7)

      // All reports should have required fields
      response.reports.forEach((report) => {
        expect(report.id).toBeDefined()
        expect(report.eventId).toBeDefined()
        expect(report.status).toBe('open') // All newly created reports should be open
        expect(report.subject).toBeDefined()
        expect(report.reportType).toBeDefined()
        expect(report.reportedBy).toBeDefined()
        expect(report.createdAt).toBeDefined()
      })
    })

    it('filters reports by subjectType (account)', async ({ network }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({
        status: 'open',
        subjectType: 'account',
      })

      // Should return 5 account reports (3 on bob, 2 on alice)
      expect(response.reports.length).toBe(5)

      // All subjects should be accounts (DIDs, not URIs)
      response.reports.forEach((report) => {
        expect(report.subject.type).toBe('account')
        expect(report.subject.subject).toMatch(/^did:/)
      })
    })

    it('filters reports by subjectType (record)', async ({ network }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({
        status: 'open',
        subjectType: 'record',
      })

      // Should return 2 record reports (1 on bob's post, 1 on alice's post)
      expect(response.reports.length).toBe(2)

      // All subjects should be records (have URI)
      response.reports.forEach((report) => {
        expect(report.subject.type).toBe('record')
        expect(report.subject.subject).toMatch(/^at:\/\//)
      })
    })

    it('filters reports by specific subject DID', async ({ network, sc }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({
        status: 'open',
        subject: sc.dids.bob,
      })

      // Should return 3 reports on bob's account
      expect(response.reports.length).toBe(3)

      response.reports.forEach((report) => {
        expect(report.subject.subject).toBe(sc.dids.bob)
      })
    })

    it('filters reports by did across account and record subjects', async ({
      network,
      sc,
    }) => {
      const modClient = network.ozone.getModClient()
      // Bob has 3 account reports and 1 report on his post — 4 total tied to his DID
      const response = await modClient.queryReports({
        status: 'open',
        did: sc.dids.bob,
      })

      expect(response.reports.length).toBe(4)

      // Each returned report's subject should resolve to bob:
      // - account subjects have subject === bob's DID
      // - record subjects are at-uris hosted by bob's DID
      response.reports.forEach((report) => {
        if (report.subject.type === 'account') {
          expect(report.subject.subject).toBe(sc.dids.bob)
        } else {
          const uri = new AtUri(report.subject.subject)
          expect(uri.host).toBe(sc.dids.bob)
        }
      })

      // Mix of subject types — 3 account, 1 record
      const accountCount = response.reports.filter(
        (r) => r.subject.type === 'account',
      ).length
      const recordCount = response.reports.filter(
        (r) => r.subject.type === 'record',
      ).length
      expect(accountCount).toBe(3)
      expect(recordCount).toBe(1)
    })

    it('filters reports by specific subject URI', async ({ network, sc }) => {
      const modClient = network.ozone.getModClient()
      const bobsPostUri = sc.posts[sc.dids.bob][0].ref.uriStr

      const response = await modClient.queryReports({
        status: 'open',
        subject: bobsPostUri,
      })

      // Should return 1 report on bob's post
      expect(response.reports.length).toBe(1)
      expect(response.reports[0].subject.subject).toBe(bobsPostUri)
    })

    it('filters reports by report type', async ({ network }) => {
      const modClient = network.ozone.getModClient()
      const spamResponse = await modClient.queryReports({
        status: 'open',
        reportTypes: [ComAtprotoModerationDefs.REASONSPAM],
      })

      // Should return 4 spam reports
      expect(spamResponse.reports.length).toBe(4)
      spamResponse.reports.forEach((report) => {
        expect(report.reportType).toBe(ComAtprotoModerationDefs.REASONSPAM)
      })

      const misleadingResponse = await modClient.queryReports({
        status: 'open',
        reportTypes: [ComAtprotoModerationDefs.REASONMISLEADING],
      })

      // Should return 3 misleading reports
      expect(misleadingResponse.reports.length).toBe(3)
      misleadingResponse.reports.forEach((report) => {
        expect(report.reportType).toBe(
          ComAtprotoModerationDefs.REASONMISLEADING,
        )
      })
    })

    it('filters reports by collection', async ({ network }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({
        status: 'open',
        collections: ['app.bsky.feed.post'],
      })

      // Should return 2 post reports
      expect(response.reports.length).toBe(2)

      response.reports.forEach((report) => {
        const uri = new AtUri(report.subject.subject)
        expect(uri.collection).toBe('app.bsky.feed.post')
      })
    })

    it('filters reports by status', async ({ network }) => {
      const modClient = network.ozone.getModClient()
      const openResponse = await modClient.queryReports({
        status: 'open',
      })

      // All 7 reports should be open
      expect(openResponse.reports.length).toBe(7)
      openResponse.reports.forEach((report) => {
        expect(report.status).toBe('open')
      })

      const closedResponse = await modClient.queryReports({
        status: 'closed',
      })

      // No reports should be closed yet
      expect(closedResponse.reports.length).toBe(0)
    })

    it('supports pagination with limit and cursor', async ({ network }) => {
      const modClient = network.ozone.getModClient()
      const firstPage = await modClient.queryReports({
        status: 'open',
        limit: 3,
      })

      expect(firstPage.reports.length).toBe(3)
      expect(firstPage.cursor).toBeDefined()

      const secondPage = await modClient.queryReports({
        status: 'open',
        limit: 3,
        cursor: firstPage.cursor,
      })

      expect(secondPage.reports.length).toBe(3)
      expect(secondPage.cursor).toBeDefined()

      // Reports should be different
      const firstPageIds = new Set(firstPage.reports.map((r) => r.id))
      const secondPageIds = new Set(secondPage.reports.map((r) => r.id))
      const intersection = [...firstPageIds].filter((id) =>
        secondPageIds.has(id),
      )
      expect(intersection.length).toBe(0)
    })

    it('sorts reports by createdAt descending by default', async ({
      network,
    }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({ status: 'open' })

      // Check that reports are sorted by createdAt descending
      for (let i = 0; i < response.reports.length - 1; i++) {
        const current = new Date(response.reports[i].createdAt)
        const next = new Date(response.reports[i + 1].createdAt)
        expect(current.getTime()).toBeGreaterThanOrEqual(next.getTime())
      }
    })

    it('supports sorting by createdAt ascending', async ({ network }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({
        status: 'open',
        sortField: 'createdAt',
        sortDirection: 'asc',
      })

      // Check that reports are sorted by createdAt ascending
      for (let i = 0; i < response.reports.length - 1; i++) {
        const current = new Date(response.reports[i].createdAt)
        const next = new Date(response.reports[i + 1].createdAt)
        expect(current.getTime()).toBeLessThanOrEqual(next.getTime())
      }
    })

    it('paginates reports with identical timestamps in ascending order', async ({
      network,
      sc,
    }) => {
      const modClient = network.ozone.getModClient()
      const db = network.ozone.ctx.db.db
      const reports = await db
        .selectFrom('report')
        .select(['id', 'createdAt'])
        .where('did', '=', sc.dids.bob)
        .where('recordPath', '=', '')
        .where('subjectMessageId', 'is', null)
        .where('subjectConvoId', 'is', null)
        .orderBy('id', 'asc')
        .execute()

      await db
        .updateTable('report')
        .set({
          createdAt: toDatetimeString('2026-01-01T00:00:00.000Z'),
        })
        .where(
          'id',
          'in',
          reports.map((report) => report.id),
        )
        .execute()

      try {
        const firstPage = await modClient.queryReports({
          status: 'open',
          subject: sc.dids.bob,
          sortField: 'createdAt',
          sortDirection: 'asc',
          limit: 2,
        })
        const secondPage = await modClient.queryReports({
          status: 'open',
          subject: sc.dids.bob,
          sortField: 'createdAt',
          sortDirection: 'asc',
          limit: 2,
          cursor: firstPage.cursor,
        })

        expect(
          [...firstPage.reports, ...secondPage.reports].map(
            (report) => report.id,
          ),
        ).toEqual(reports.map((report) => report.id))
      } finally {
        await Promise.all(
          reports.map((report) =>
            db
              .updateTable('report')
              .set({ createdAt: report.createdAt })
              .where('id', '=', report.id)
              .execute(),
          ),
        )
      }
    })

    it('includes subject details in report view', async ({ network }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({
        status: 'open',
        limit: 1,
      })

      const report = response.reports[0]

      // Subject should have full details
      expect(report.subject).toBeDefined()
      expect(report.subject.type).toBeDefined()
      expect(report.subject.subject).toBeDefined()

      // Should have either repo or record details
      if (report.subject.type === 'account') {
        expect(report.subject.repo).toBeDefined()
      } else {
        expect(report.subject.record).toBeDefined()
      }
    })

    it('combines multiple filters correctly', async ({ network }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({
        status: 'open',
        subjectType: 'account',
        reportTypes: [ComAtprotoModerationDefs.REASONSPAM],
      })

      // Should return spam reports on accounts only
      response.reports.forEach((report) => {
        expect(report.subject.type).toBe('account')
        expect(report.reportType).toBe(ComAtprotoModerationDefs.REASONSPAM)
      })
    })
  })

  describe('message and conversation subjectType filtering', () => {
    it('filters reports by subjectType (conversation)', async ({
      network,
      sc,
      chatReports: { convoId },
    }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({
        status: 'open',
        subjectType: 'conversation',
      })

      expect(response.reports.length).toBe(1)
      expect(response.reports[0].comment).toBe('Report on a conversation')

      // Conversation subjects surface as 'chat' with a synthetic at-uri,
      // matching the addressing convention used by queryEvents.
      expect(response.reports[0].subject.type).toBe('chat')
      expect(response.reports[0].subject.subject).toBe(
        `at://${sc.dids.carol}/chat.bsky.convo/${convoId}`,
      )
    })

    it('filters reports by conversation subject at-uri', async ({
      network,
      sc,
      chatReports: { convoId },
    }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({
        status: 'open',
        subject: `at://${sc.dids.carol}/chat.bsky.convo/${convoId}`,
      })

      expect(response.reports.length).toBe(1)
      expect(response.reports[0].comment).toBe('Report on a conversation')
    })

    it('filters reports by subjectType (message)', async ({
      network,
      sc,
      chatReports: { messageId },
    }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({
        status: 'open',
        subjectType: 'message',
      })

      expect(response.reports.length).toBe(1)
      expect(response.reports[0].comment).toBe('Report on a message')

      // Message subjects surface as 'chat' with a synthetic at-uri whose
      // rkey is the messageId.
      expect(response.reports[0].subject.type).toBe('chat')
      expect(response.reports[0].subject.subject).toBe(
        `at://${sc.dids.carol}/chat.bsky.convo.message/${messageId}`,
      )
    })

    it('filters reports by message subject at-uri', async ({
      network,
      sc,
      chatReports: { messageId },
    }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({
        status: 'open',
        subject: `at://${sc.dids.carol}/chat.bsky.convo.message/${messageId}`,
      })

      expect(response.reports.length).toBe(1)
      expect(response.reports[0].comment).toBe('Report on a message')
    })

    it("includes the convo's own subject status on conversation reports", async ({
      network,
      sc,
      chatReports: { convoId },
    }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({
        status: 'open',
        subjectType: 'conversation',
      })

      // The convoRef report created a moderation_subject_status row keyed by
      // (did, convoId); the report view should surface that status, not the
      // account's.
      const status = response.reports[0].subject.status
      expect(status).toBeDefined()
      expect(status?.reviewState).toBe(ToolsOzoneModerationDefs.REVIEWOPEN)
      expect(status?.subject).toMatchObject({
        $type: 'chat.bsky.convo.defs#convoRef',
        did: sc.dids.carol,
        convoId,
      })
    })

    it('includes the message subject status on message reports', async ({
      network,
      sc,
      chatReports: { convoId, messageId },
    }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({
        status: 'open',
        subjectType: 'message',
      })

      const status = response.reports[0].subject.status
      expect(status).toBeDefined()
      expect(status?.subject).toMatchObject({
        $type: 'chat.bsky.convo.defs#messageRef',
        did: sc.dids.carol,
        convoId,
        messageId,
      })
    })

    it('excludes message and conversation reports from a DID subject query', async ({
      network,
      sc,
    }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({
        status: 'open',
        subject: sc.dids.carol,
      })

      // Chat reports are addressed by their synthetic at-uris, not the
      // owner DID.
      response.reports.forEach((report) => {
        expect(report.comment).not.toBe('Report on a conversation')
        expect(report.comment).not.toBe('Report on a message')
      })
    })

    it('excludes message and conversation reports from the account filter', async ({
      network,
    }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({
        status: 'open',
        subjectType: 'account',
      })

      // Message and conversation reports also have an empty recordPath; they
      // must not surface as account reports.
      expect(response.reports.length).toBeGreaterThan(0)
      response.reports.forEach((report) => {
        expect(report.subject.subject).toMatch(/^did:/)
        expect(report.comment).not.toBe('Report on a conversation')
        expect(report.comment).not.toBe('Report on a message')
      })
    })
  })

  describe('isMuted filtering', () => {
    it('marks reports as muted when reporter is muted', async ({
      network,
      mutedReports: { mutedReporterReportId },
    }) => {
      const modClient = network.ozone.getModClient()
      const allMuted = await modClient.queryReports({
        status: 'open',
        isMuted: true,
      })
      const mutedReport = allMuted.reports.find(
        (r) => r.id === mutedReporterReportId,
      )
      expect(mutedReport).toBeDefined()
      expect(mutedReport!.isMuted).toBe(true)
    })

    it('marks reports as muted when subject is muted', async ({
      network,
      mutedReports: { mutedSubjectReportId },
    }) => {
      const modClient = network.ozone.getModClient()
      const allMuted = await modClient.queryReports({
        status: 'open',
        isMuted: true,
      })
      const mutedReport = allMuted.reports.find(
        (r) => r.id === mutedSubjectReportId,
      )
      expect(mutedReport).toBeDefined()
      expect(mutedReport!.isMuted).toBe(true)
    })

    it('excludes muted reports by default (isMuted=false)', async ({
      network,
      mutedReports: { mutedReporterReportId, mutedSubjectReportId },
    }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({
        status: 'open',
        isMuted: false,
      })
      response.reports.forEach((report) => {
        expect(report.isMuted).toBe(false)
      })
      // Should not contain our muted reports
      const ids = response.reports.map((r) => r.id)
      expect(ids).not.toContain(mutedReporterReportId)
      expect(ids).not.toContain(mutedSubjectReportId)
    })

    it('returns only muted reports when isMuted=true', async ({ network }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({
        status: 'open',
        isMuted: true,
      })
      expect(response.reports.length).toBeGreaterThanOrEqual(2)
      response.reports.forEach((report) => {
        expect(report.isMuted).toBe(true)
      })
    })

    it('defaults to excluding muted reports when isMuted is not specified', async ({
      network,
    }) => {
      const modClient = network.ozone.getModClient()
      // The lexicon default for isMuted is false, so calling without it
      // should behave the same as isMuted=false
      const defaultReports = await modClient.queryReports({ status: 'open' })
      const explicitFalse = await modClient.queryReports({
        status: 'open',
        isMuted: false,
      })
      expect(defaultReports.reports.length).toBe(explicitFalse.reports.length)
      defaultReports.reports.forEach((report) => {
        expect(report.isMuted).toBe(false)
      })
    })
  })

  describe('assignedTo filtering', () => {
    it('filters reports by assignedTo DID', async ({
      network,
      assignedReportIds,
    }) => {
      const modClient = network.ozone.getModClient()
      const adminDid = network.ozone.adminAccnt.did
      const response = await modClient.queryReports({
        status: 'assigned',
        assignedTo: adminDid,
      })

      expect(response.reports.length).toBe(2)
      const returnedIds = response.reports.map((r) => r.id)
      expect(returnedIds).toEqual(expect.arrayContaining(assignedReportIds))

      // Each returned report should have an assignment with the admin DID
      response.reports.forEach((report) => {
        expect(report.assignment).toBeDefined()
        expect(report.assignment!.did).toBe(adminDid)
      })
    })

    it('returns empty when filtering by a DID with no assignments', async ({
      network,
    }) => {
      const modClient = network.ozone.getModClient()
      const response = await modClient.queryReports({
        status: 'assigned',
        assignedTo: 'did:plc:nonexistent',
      })

      expect(response.reports.length).toBe(0)
    })

    it('combines assignedTo with status filter', async ({ network }) => {
      const modClient = network.ozone.getModClient()
      const adminDid = network.ozone.adminAccnt.did
      const response = await modClient.queryReports({
        assignedTo: adminDid,
        status: 'assigned',
      })

      // Permanently assigned reports should have status 'assigned'
      expect(response.reports.length).toBe(2)
      response.reports.forEach((report) => {
        expect(report.status).toBe('assigned')
        expect(report.assignment).toBeDefined()
        expect(report.assignment!.did).toBe(adminDid)
      })
    })

    it('stops returning report after unassignment', async ({
      network,
      assignedReportIds,
    }) => {
      const modClient = network.ozone.getModClient()
      const adminDid = network.ozone.adminAccnt.did
      const reportIdToUnassign = assignedReportIds[0]

      await unassignReport(network, { reportId: reportIdToUnassign })

      const response = await modClient.queryReports({
        status: 'assigned',
        assignedTo: adminDid,
      })

      const returnedIds = response.reports.map((r) => r.id)
      expect(returnedIds).not.toContain(reportIdToUnassign)
      // The other assigned report should still be there
      expect(returnedIds).toContain(assignedReportIds[1])
    })
  })
})
