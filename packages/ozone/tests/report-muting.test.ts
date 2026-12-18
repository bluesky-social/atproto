import { describe, expect } from 'vitest'
import {
  ComAtprotoModerationDefs,
  ToolsOzoneModerationDefs,
} from '@atproto/api'
import type { ModeratorClient } from '@atproto/dev-env'
import { com, tools } from '../src/lexicons/index.js'
import { postsTest } from './_fixtures.js'

const it = postsTest

const assertSubjectStatus = async (
  modClient: ModeratorClient,
  subject: string,
  status?: string,
): Promise<ToolsOzoneModerationDefs.SubjectStatusView | undefined> => {
  const res = await modClient.queryStatuses({
    subject,
  })
  expect(res.subjectStatuses[0]?.reviewState).toEqual(status)
  return res.subjectStatuses[0]
}

describe('report-muting', () => {
  it.for([
    { name: 'null', durationInHours: null, status: 400 },
    { name: 'fractional', durationInHours: 1.5, status: 400 },
    { name: 'string', durationInHours: '24', status: 400 },
    { name: 'boolean', durationInHours: true, status: 400 },
    { name: 'NaN', durationInHours: NaN, status: 400 },
    { name: 'infinite', durationInHours: Infinity, status: 400 },
    {
      name: 'unsafe integer',
      durationInHours: Number.MAX_SAFE_INTEGER + 1,
      status: 400,
    },
    {
      name: 'invalid date',
      durationInHours: Number.MAX_SAFE_INTEGER,
      status: 500,
    },
    { name: 'beyond year 9999', durationInHours: 80_000_000, status: 500 },
  ])(
    'rejects a $name duration without recording an event',
    async ({ durationInHours, status }, { network, sc }) => {
      const modClient = network.ozone.getModClient()
      const params = {
        subject: sc.dids.carol,
        types: [tools.ozone.moderation.defs.modEventMuteReporter.$type],
      }
      const before = await modClient.queryEvents(params)
      await expect(
        modClient.emitEvent({
          // @ts-expect-error Deliberately send values outside the integer API contract.
          event: {
            $type: tools.ozone.moderation.defs.modEventMuteReporter.$type,
            durationInHours,
          },
          subject: {
            $type: com.atproto.admin.defs.repoRef.$type,
            did: sc.dids.carol,
          },
        }),
      ).rejects.toSatisfy((err) => {
        expect(err.status).toBe(status)
        expect(err.error).toBe(
          status === 400 ? 'InvalidRequest' : 'InternalServerError',
        )
        return true
      })
      const after = await modClient.queryEvents(params)
      expect(after.events.map(({ id }) => id)).toEqual(
        before.events.map(({ id }) => id),
      )
    },
  )

  it.for([{ name: 'zero', durationInHours: 0 }])(
    'keeps reporter mutes with $name duration active until explicitly unmuted',
    async ({ durationInHours }, { network, sc }) => {
      const modClient = network.ozone.getModClient()
      const post = await sc.post(sc.dids.bob, 'Reporter mute regression')
      const subject = {
        $type: com.atproto.repo.strongRef.$type,
        uri: post.ref.uriStr,
        cid: post.ref.cidStr,
      }
      const reporter = {
        $type: com.atproto.admin.defs.repoRef.$type,
        did: sc.dids.carol,
      }

      const mute = await modClient.emitEvent({
        event: {
          $type: tools.ozone.moderation.defs.modEventMuteReporter.$type,
          durationInHours,
        },
        subject: reporter,
      })
      expect(mute.event).toMatchObject({
        $type: tools.ozone.moderation.defs.modEventMuteReporter.$type,
        durationInHours: 0,
      })
      const {
        subjectStatuses: [mutedStatus],
      } = await modClient.queryStatuses({
        subject: sc.dids.carol,
      })
      expect(mutedStatus.muteReportingUntil).toBe('9999-12-31T23:59:59.999Z')

      const mutedReport = await sc.createReport({
        reportedBy: sc.dids.carol,
        reasonType: com.atproto.moderation.defs.ReasonMisleading,
        subject,
      })
      await network.processAll()
      await assertSubjectStatus(
        modClient,
        subject.uri,
        ToolsOzoneModerationDefs.REVIEWNONE,
      )
      const muted = await modClient.queryReports({
        status: 'open',
        subject: subject.uri,
        isMuted: true,
      })
      expect(muted.reports).toEqual([
        expect.objectContaining({ eventId: mutedReport.id, isMuted: true }),
      ])

      await modClient.emitEvent({
        event: {
          $type: tools.ozone.moderation.defs.modEventUnmuteReporter.$type,
        },
        subject: reporter,
      })
      const {
        subjectStatuses: [unmutedStatus],
      } = await modClient.queryStatuses({
        subject: sc.dids.carol,
      })
      expect(unmutedStatus.muteReportingUntil).toBeUndefined()
      const unmutedReport = await sc.createReport({
        reportedBy: sc.dids.carol,
        reasonType: com.atproto.moderation.defs.ReasonMisleading,
        subject,
      })
      await network.processAll()
      await assertSubjectStatus(
        modClient,
        subject.uri,
        ToolsOzoneModerationDefs.REVIEWOPEN,
      )
      const unmuted = await modClient.queryReports({
        status: 'open',
        subject: subject.uri,
        isMuted: false,
      })
      expect(unmuted.reports).toEqual([
        expect.objectContaining({ eventId: unmutedReport.id, isMuted: false }),
      ])
    },
  )

  it.for([
    { name: 'six-hour', durationInHours: 6, expectedHours: 6 },
    { name: '24-hour', durationInHours: 24, expectedHours: 24 },
    { name: 'omitted', durationInHours: undefined, expectedHours: 24 },
  ])(
    'uses the expected expiry with $name duration',
    async ({ durationInHours, expectedHours }, { network, sc }) => {
      const modClient = network.ozone.getModClient()
      const post = await sc.post(sc.dids.bob, 'Timed reporter mute regression')
      const bobsPostSubject = {
        $type: 'com.atproto.repo.strongRef',
        uri: post.ref.uriStr,
        cid: post.ref.cidStr,
      }
      const carolsAccountSubject = {
        $type: 'com.atproto.admin.defs#repoRef',
        did: sc.dids.carol,
      }

      const muteStartedAt = Date.now()
      const mute = await modClient.emitEvent({
        event: {
          $type: 'tools.ozone.moderation.defs#modEventMuteReporter',
          durationInHours,
        },
        subject: carolsAccountSubject,
      })
      expect(mute.event).toMatchObject({
        $type: tools.ozone.moderation.defs.modEventMuteReporter.$type,
        durationInHours: expectedHours,
      })
      await sc.createReport({
        reportedBy: sc.dids.carol,
        reasonType: ComAtprotoModerationDefs.REASONMISLEADING,
        reason: 'misleading',
        subject: bobsPostSubject,
      })

      // Verify that a subject status was not created for bob's post since the reporter was muted
      await assertSubjectStatus(
        modClient,
        bobsPostSubject.uri,
        ToolsOzoneModerationDefs.REVIEWNONE,
      )
      // Verify, however, that the event was logged
      await modClient.queryEvents({
        subject: bobsPostSubject.uri,
      })

      // Verify that reporting mute duration is stored for the reporter
      const carolsStatus = await assertSubjectStatus(
        modClient,
        sc.dids.carol,
        ToolsOzoneModerationDefs.REVIEWNONE,
      )
      const muteUntil = new Date(
        `${carolsStatus?.muteReportingUntil}`,
      ).getTime()
      expect(muteUntil).toBeGreaterThanOrEqual(
        muteStartedAt + expectedHours * 60 * 60 * 1000,
      )
      expect(muteUntil).toBeLessThanOrEqual(
        Date.now() + expectedHours * 60 * 60 * 1000,
      )

      await modClient.emitEvent({
        event: {
          $type: 'tools.ozone.moderation.defs#modEventUnmuteReporter',
        },
        subject: carolsAccountSubject,
      })
      await sc.createReport({
        reportedBy: sc.dids.carol,
        reasonType: ComAtprotoModerationDefs.REASONMISLEADING,
        reason: 'misleading',
        subject: bobsPostSubject,
      })

      // Verify that a subject status was created for bob's post since the reporter was no longer muted
      await assertSubjectStatus(
        modClient,
        bobsPostSubject.uri,
        ToolsOzoneModerationDefs.REVIEWOPEN,
      )
    },
  )
})
