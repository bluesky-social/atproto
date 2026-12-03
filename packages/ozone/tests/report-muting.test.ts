import { describe, expect } from 'vitest'
import {
  ComAtprotoModerationDefs,
  ToolsOzoneModerationDefs,
} from '@atproto/api'
import type { ModeratorClient } from '@atproto/dev-env'
import { postsTest } from '@atproto/dev-infra/fixtures'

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
  it('does not change reviewState when muted reporter reports', async ({
    network,
    sc,
  }) => {
    const modClient = network.ozone.getModClient()
    const bobsPostSubject = {
      $type: 'com.atproto.repo.strongRef',
      uri: sc.posts[sc.dids.bob][1].ref.uriStr,
      cid: sc.posts[sc.dids.bob][1].ref.cidStr,
    }
    const carolsAccountSubject = {
      $type: 'com.atproto.admin.defs#repoRef',
      did: sc.dids.carol,
    }

    await modClient.emitEvent({
      event: {
        $type: 'tools.ozone.moderation.defs#modEventMuteReporter',
        durationInHours: 24,
      },
      subject: carolsAccountSubject,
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
    expect(
      new Date(`${carolsStatus?.muteReportingUntil}`).getTime(),
    ).toBeGreaterThan(Date.now())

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
  })
})
