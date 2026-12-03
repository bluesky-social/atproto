import { describe, expect } from 'vitest'
import { ComAtprotoModerationDefs } from '@atproto/api'
import { postsTest } from '@atproto/dev-infra/fixtures'
import { toDatetimeString } from '@atproto/lex'
import type { DidString } from '@atproto/syntax'
import { parseStrikeSuspensionConfig } from '../src/config/strike-suspension.js'
import { tools } from '../src/lexicons/index.js'
import { reportForEvent } from './_inbox.js'

const it = postsTest.extend(
  'inbox',
  { scope: 'file' },
  async ({ network, sc }) => {
    const modClient = network.ozone.getModClient()
    const proxyHeader = `${network.ozone.ctx.cfg.service.did}#atproto_labeler`

    function call(did: DidString, method: string, params: object = {}) {
      return sc.agent.call(method, params, undefined, {
        headers: { ...sc.getHeaders(did), 'atproto-proxy': proxyHeader },
      })
    }

    async function reportIdForEvent(eventId: number) {
      return (await reportForEvent(modClient, eventId)).id
    }

    return { call, reportIdForEvent }
  },
)

describe('viewer inbox reports', () => {
  it("lists only the viewer's reports and uses report IDs for detail links", async ({
    network,
    sc,
    inbox: { call, reportIdForEvent },
  }) => {
    const proxyHeader = `${network.ozone.ctx.cfg.service.did}#atproto_labeler`
    const bobReport = await sc.createReport({
      reasonType: ComAtprotoModerationDefs.REASONSPAM,
      reason: 'Repeated scam links',
      subject: { $type: 'com.atproto.admin.defs#repoRef', did: sc.dids.alice },
      reportedBy: sc.dids.bob,
    })
    const carolReport = await sc.createReport({
      reasonType: ComAtprotoModerationDefs.REASONSPAM,
      subject: { $type: 'com.atproto.admin.defs#repoRef', did: sc.dids.alice },
      reportedBy: sc.dids.carol,
    })
    await network.processAll()
    const bobId = await reportIdForEvent(bobReport.id)
    const carolId = await reportIdForEvent(carolReport.id)

    const { data: page } = await call(
      sc.dids.bob,
      'tools.ozone.inbox.listReports',
    )
    expect(page.reports.map((r: { id: number }) => r.id)).toContain(bobId)
    expect(page.reports.map((r: { id: number }) => r.id)).not.toContain(carolId)
    const { data: detail } = await call(
      sc.dids.bob,
      'tools.ozone.inbox.getReport',
      {
        id: bobId,
      },
    )
    expect(detail.report).toMatchObject({
      id: bobId,
      reasonType: ComAtprotoModerationDefs.REASONSPAM,
      reason: 'Repeated scam links',
      status: 'pending',
    })
    expect(detail.resolution).toBeUndefined()
    await expect(
      call(sc.dids.bob, 'tools.ozone.inbox.getReport', {
        id: carolId,
      }),
    ).rejects.toMatchObject({ error: 'NotFound' })
    const preview = await fetch(
      `${network.ozone.url}/xrpc/tools.ozone.inbox.getReport?did=${encodeURIComponent(sc.dids.bob)}&id=${bobId}`,
      {
        headers: await network.ozone.modHeaders('tools.ozone.inbox.getReport'),
      },
    )
    expect(preview.status).toBe(200)
    expect((await preview.json()).report.id).toBe(bobId)
    const forbidden = await sc.agent.fetchHandler(
      `/xrpc/tools.ozone.inbox.getReport?did=${encodeURIComponent(sc.dids.bob)}&id=${bobId}`,
      {
        headers: {
          ...sc.getHeaders(sc.dids.carol),
          'atproto-proxy': proxyHeader,
        },
      },
    )
    expect(forbidden.status).toBe(403)
  })

  it('pages by a stable cursor and derives unread state from the section watermark', async ({
    network,
    sc,
    inbox: { call, reportIdForEvent },
  }) => {
    const first = await sc.createReport({
      reasonType: ComAtprotoModerationDefs.REASONSPAM,
      subject: { $type: 'com.atproto.admin.defs#repoRef', did: sc.dids.carol },
      reportedBy: sc.dids.bob,
    })
    const second = await sc.createReport({
      reasonType: ComAtprotoModerationDefs.REASONSPAM,
      subject: { $type: 'com.atproto.admin.defs#repoRef', did: sc.dids.carol },
      reportedBy: sc.dids.bob,
    })
    await network.processAll()
    const ids = [
      await reportIdForEvent(first.id),
      await reportIdForEvent(second.id),
    ]

    const { data: page1 } = await call(
      sc.dids.bob,
      'tools.ozone.inbox.listReports',
      {
        limit: 1,
        sortField: 'createdAt',
      },
    )
    const { data: page2 } = await call(
      sc.dids.bob,
      'tools.ozone.inbox.listReports',
      {
        limit: 1,
        sortField: 'createdAt',
        cursor: page1.cursor,
      },
    )
    expect(page1.reports).toHaveLength(1)
    expect(page2.reports).toHaveLength(1)
    expect(page1.reports[0].id).not.toBe(page2.reports[0].id)
    expect(ids).toContain(page1.reports[0].id)

    await network.ozone.ctx.db.db
      .insertInto('inbox_seen')
      .values({
        did: sc.dids.bob,
        section: 'reports',
        seenAt: toDatetimeString(Date.now() + 1000),
      })
      .execute()
    const { data: read } = await call(
      sc.dids.bob,
      'tools.ozone.inbox.listReports',
      {
        filter: 'unread',
      },
    )
    expect(read.reports).toHaveLength(0)
    const { data: all } = await call(
      sc.dids.bob,
      'tools.ozone.inbox.listReports',
    )
    expect(all.reports.every((r: { isRead: boolean }) => r.isRead)).toBe(true)
  })

  it.for([
    'bogus',
    '2026-99-99T00:00:00.000Z::1',
    'not-a-date::1',
    '2026-09-29T00:00:00.000Z::9007199254740992',
  ])(
    'rejects malformed report cursor %s',
    async (cursor, { sc, inbox: { call } }) => {
      await expect(
        call(sc.dids.bob, 'tools.ozone.inbox.listReports', { cursor }),
      ).rejects.toMatchObject({ error: 'InvalidRequest' })
    },
  )

  it('shows only the action linked to a resolved report', async ({
    network,
    sc,
    inbox: { call },
  }) => {
    const modClient = network.ozone.getModClient()
    const report = await sc.createReport({
      reasonType: ComAtprotoModerationDefs.REASONSPAM,
      subject: { $type: 'com.atproto.admin.defs#repoRef', did: sc.dids.carol },
      reportedBy: sc.dids.bob,
    })
    await network.processAll()
    const row = await reportForEvent(modClient, report.id)
    await modClient.emitEvent({
      event: {
        $type: 'tools.ozone.moderation.defs#modEventTakedown',
        comment: 'MODERATOR-ONLY-COMMENT',
      },
      subject: { $type: 'com.atproto.admin.defs#repoRef', did: sc.dids.carol },
      reportAction: { ids: [row.id] },
    })
    await network.processAll()

    const { data } = await call(sc.dids.bob, 'tools.ozone.inbox.getReport', {
      id: row.id,
    })
    expect(data.report.status).toBe('resolved')
    expect(data.resolution).toMatchObject({
      outcome: 'actionTaken',
      actionTaken: 'accountTakedown',
      scope: 'network',
    })
    expect(JSON.stringify(data)).not.toContain('MODERATOR-ONLY-COMMENT')
    const { data: standing } = await call(
      sc.dids.carol,
      'tools.ozone.inbox.getAccountStatus',
    )
    expect(standing.standing).toBe('atRisk')

    const agent = network.ozone.getAgent()
    const headers = await network.ozone.modHeaders(
      'tools.ozone.report.createActivity',
      'admin',
    )
    for (const type of ['reopenActivity', 'closeActivity']) {
      await agent.tools.ozone.report.createActivity(
        {
          reportId: row.id,
          activity: { $type: `tools.ozone.report.defs#${type}` },
          internalNote: 'PRIVATE CLOSURE NOTE',
        },
        { headers, encoding: 'application/json' },
      )
    }
    const { data: later } = await call(
      sc.dids.bob,
      'tools.ozone.inbox.getReport',
      { id: row.id },
    )
    expect(later.resolution.outcome).toBe('noAction')
    expect(later.resolution.actionTaken).toBeUndefined()
    expect(JSON.stringify(later)).not.toContain('PRIVATE CLOSURE NOTE')
  })

  it.for(['createActivity', 'closeReports'] as const)(
    'returns noAction for a report closed through %s without a linked action',
    async (method, { network, sc, inbox: { call, reportIdForEvent } }) => {
      const report = await sc.createReport({
        reasonType: ComAtprotoModerationDefs.REASONSPAM,
        subject: {
          $type: 'com.atproto.admin.defs#repoRef',
          did: sc.dids.alice,
        },
        reportedBy: sc.dids.bob,
      })
      await network.processAll()
      const id = await reportIdForEvent(report.id)
      const agent = network.ozone.getAgent()

      if (method === 'createActivity') {
        await agent.tools.ozone.report.createActivity(
          {
            reportId: id,
            activity: tools.ozone.report.defs.closeActivity.$build({}),
          },
          {
            headers: await network.ozone.modHeaders(
              tools.ozone.report.createActivity.$lxm,
              'admin',
            ),
          },
        )
      } else {
        await agent.tools.ozone.report.closeReports(
          { subject: sc.dids.alice },
          {
            headers: await network.ozone.modHeaders(
              tools.ozone.report.closeReports.$lxm,
              'admin',
            ),
          },
        )
      }

      const { data } = await call(sc.dids.bob, 'tools.ozone.inbox.getReport', {
        id,
      })
      expect(data.report.status).toBe('resolved')
      expect(data.resolution.outcome).toBe('noAction')
      expect(data.resolution.actionTaken).toBeUndefined()
    },
  )

  it('derives standing from configured strike thresholds and active enforcement through the API', async ({
    network,
    sc,
    inbox: { call },
  }) => {
    const modClient = network.ozone.getModClient()
    Object.assign(
      network.ozone.ctx.cfg.strikeSuspension,
      parseStrikeSuspensionConfig('3:24,6:72,9:168,15:Infinity'),
    )
    const { did } = await sc.createAccount('standing', {
      handle: 'standing.test',
      email: 'standing@test.com',
      password: 'standing-pass',
    })
    for (let index = 0; index < 3; index++)
      await sc.post(did, `Standing fixture ${index}`)
    await network.processAll()
    const getStanding = async () =>
      (await call(did, 'tools.ozone.inbox.getAccountStatus')).data
    expect(await getStanding()).toMatchObject({
      standing: 'good',
      hasActiveStrikes: false,
      enforcement: { state: 'none' },
    })
    for (const [index, expected] of ['good', 'warning', 'atRisk'].entries()) {
      const { ref } = sc.posts[did][index]
      await modClient.emitEvent({
        event: {
          $type: 'tools.ozone.moderation.defs#modEventTakedown',
          strikeCount: 3,
        },
        subject: {
          $type: 'com.atproto.repo.strongRef',
          uri: ref.uriStr,
          cid: ref.cidStr,
        },
      })
      const result = await getStanding()
      expect(result).toMatchObject({
        standing: expected,
        hasActiveStrikes: true,
        enforcement: { state: 'none' },
      })
      expect(result).not.toHaveProperty('activeStrikeCount')
    }
    const { ref } = sc.posts[did][2]
    await modClient.emitEvent({
      event: {
        $type: 'tools.ozone.moderation.defs#modEventReverseTakedown',
        strikeCount: -9,
      },
      subject: {
        $type: 'com.atproto.repo.strongRef',
        uri: ref.uriStr,
        cid: ref.cidStr,
      },
    })
    expect(await getStanding()).toMatchObject({
      standing: 'good',
      hasActiveStrikes: false,
    })
    await modClient.emitEvent({
      event: {
        $type: 'tools.ozone.moderation.defs#modEventTakedown',
        durationInHours: 24,
        targetServices: ['appview'],
      },
      subject: { $type: 'com.atproto.admin.defs#repoRef', did },
    })
    expect((await getStanding()).enforcement).toEqual({
      state: 'suspended',
      expiresAt: expect.any(String),
    })
    const expiredAt = toDatetimeString(Date.now() - 1_000)
    // @NOTE Simulate an expiry before the daemon has processed the reversal.
    await network.ozone.ctx.db.db
      .updateTable('moderation_subject_status')
      .set({ suspendUntil: expiredAt })
      .where('did', '=', did)
      .where('recordPath', '=', '')
      .where('convoId', '=', '')
      .execute()
    expect(await getStanding()).toMatchObject({
      enforcement: { state: 'suspended', expiresAt: expiredAt },
      expiresAt: expiredAt,
    })
    await modClient.emitEvent({
      event: { $type: 'tools.ozone.moderation.defs#modEventReverseTakedown' },
      subject: { $type: 'com.atproto.admin.defs#repoRef', did },
    })
    expect((await getStanding()).enforcement).toEqual({ state: 'none' })
    await modClient.emitEvent({
      event: { $type: 'tools.ozone.moderation.defs#modEventTakedown' },
      subject: { $type: 'com.atproto.admin.defs#repoRef', did },
    })
    expect(await getStanding()).toMatchObject({
      standing: 'atRisk',
      hasActiveStrikes: false,
      enforcement: { state: 'takendown' },
    })
  })
})
