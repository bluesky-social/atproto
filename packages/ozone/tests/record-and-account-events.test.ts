import assert from 'node:assert'
import { describe, expect } from 'vitest'
import {
  ComAtprotoAdminDefs,
  ComAtprotoModerationDefs,
  ComAtprotoRepoStrongRef,
  ToolsOzoneModerationDefs,
  type ToolsOzoneModerationEmitEvent,
} from '@atproto/api'
import type { ModeratorClient } from '@atproto/dev-env'
import { postsTest } from '@atproto/dev-infra/fixtures'

const it = postsTest

const getSubjectStatus = async (
  modClient: ModeratorClient,
  subject: string,
): Promise<ToolsOzoneModerationDefs.SubjectStatusView | undefined> => {
  const res = await modClient.queryStatuses({
    subject,
  })
  return res.subjectStatuses[0]
}

const emitRecordEvent = async (
  modClient: ModeratorClient,
  subject: ToolsOzoneModerationEmitEvent.InputSchema['subject'],
  op: 'create' | 'update' | 'delete',
) => {
  return await modClient.emitEvent(
    {
      event: {
        op,
        timestamp: new Date().toISOString(),
        $type: 'tools.ozone.moderation.defs#recordEvent',
      },
      subject,
      createdBy: 'did:example:admin',
    },
    'admin',
  )
}

const emitAccountEvent = async (
  modClient: ModeratorClient,
  subject: ToolsOzoneModerationEmitEvent.InputSchema['subject'],
  active: boolean,
  status?: 'takendown' | 'deleted' | 'deactivated' | 'suspended',
) => {
  return await modClient.emitEvent(
    {
      event: {
        status,
        active,
        timestamp: new Date().toISOString(),
        $type: 'tools.ozone.moderation.defs#accountEvent',
      },
      subject,
      createdBy: 'did:example:admin',
    },
    'admin',
  )
}

describe('record and account events on moderation subjects', () => {
  describe('record events', () => {
    it('saves updated and deleted timestamps and record status', async ({
      network,
      sc,
    }) => {
      const modClient = network.ozone.getModClient()
      const bobsPostSubject = {
        $type: 'com.atproto.repo.strongRef',
        uri: sc.posts[sc.dids.bob][1].ref.uriStr,
        cid: sc.posts[sc.dids.bob][1].ref.cidStr,
      }

      await sc.createReport({
        reportedBy: sc.dids.carol,
        reasonType: ComAtprotoModerationDefs.REASONMISLEADING,
        reason: 'misleading',
        subject: bobsPostSubject,
      })

      await emitRecordEvent(modClient, bobsPostSubject, 'update')
      const statusAfterUpdate = await getSubjectStatus(
        modClient,
        bobsPostSubject.uri,
      )
      assert(
        ToolsOzoneModerationDefs.isRecordHosting(statusAfterUpdate?.hosting),
      )
      expect(statusAfterUpdate.hosting?.updatedAt).toBeTruthy()

      await emitRecordEvent(modClient, bobsPostSubject, 'delete')
      const statusAfterDelete = await getSubjectStatus(
        modClient,
        bobsPostSubject.uri,
      )
      assert(
        ToolsOzoneModerationDefs.isRecordHosting(statusAfterDelete?.hosting),
      )
      expect(statusAfterDelete.hosting?.deletedAt).toBeTruthy()
      expect(statusAfterDelete.hosting?.status).toEqual('deleted')
      // Ensure that due to delete or update event, review state does not change
      expect(statusAfterDelete.reviewState).toEqual(
        ToolsOzoneModerationDefs.REVIEWOPEN,
      )
    })
  })
  describe('account/identity events', () => {
    it('saves updated and deleted timestamps and account status', async ({
      network,
      sc,
    }) => {
      const modClient = network.ozone.getModClient()
      const carolsAccountSubject = {
        $type: 'com.atproto.admin.defs#repoRef',
        did: sc.dids.carol,
      }

      await sc.createReport({
        reportedBy: sc.dids.carol,
        reasonType: ComAtprotoModerationDefs.REASONMISLEADING,
        reason: 'misleading',
        subject: carolsAccountSubject,
      })

      await emitAccountEvent(
        modClient,
        carolsAccountSubject,
        false,
        'deactivated',
      )
      const statusAfterDeactivation = await getSubjectStatus(
        modClient,
        carolsAccountSubject.did,
      )
      assert(
        ToolsOzoneModerationDefs.isAccountHosting(
          statusAfterDeactivation?.hosting,
        ),
      )
      expect(statusAfterDeactivation.hosting.deactivatedAt).toBeTruthy()
      expect(statusAfterDeactivation.hosting.status).toEqual('deactivated')
      expect(statusAfterDeactivation.reviewState).toEqual(
        ToolsOzoneModerationDefs.REVIEWOPEN,
      )

      await emitAccountEvent(modClient, carolsAccountSubject, true)
      const statusAfterReactivation = await getSubjectStatus(
        modClient,
        carolsAccountSubject.did,
      )
      assert(
        ToolsOzoneModerationDefs.isAccountHosting(
          statusAfterReactivation?.hosting,
        ),
      )
      expect(statusAfterReactivation.hosting.updatedAt).toBeTruthy()
      expect(statusAfterReactivation.hosting.status).toEqual('active')
      expect(statusAfterReactivation.hosting.deletedAt).toBeFalsy()
    })

    it('gets statuses by hosting properties', async ({ network, sc }) => {
      const modClient = network.ozone.getModClient()
      await Promise.all([
        emitAccountEvent(
          modClient,
          {
            $type: 'com.atproto.admin.defs#repoRef',
            did: sc.dids.carol,
          },
          false,
          'deactivated',
        ),
        emitAccountEvent(
          modClient,
          {
            $type: 'com.atproto.admin.defs#repoRef',
            did: sc.dids.bob,
          },
          false,
          'deleted',
        ),
      ])
      const [
        { subjectStatuses: deactivatedOrDeletedStatuses },
        { subjectStatuses: deletedStatusesInPastDay },
        { subjectStatuses: deletedStatusesBeforeYesterday },
      ] = await Promise.all([
        modClient.queryStatuses({
          hostingStatuses: ['deactivated', 'deleted'],
        }),
        modClient.queryStatuses({
          hostingDeletedAfter: new Date(
            Date.now() - 1000 * 60 * 60 * 24,
          ).toISOString(),
        }),
        modClient.queryStatuses({
          hostingDeletedBefore: new Date(
            Date.now() - 1000 * 60 * 60 * 24,
          ).toISOString(),
        }),
      ])

      expect(deactivatedOrDeletedStatuses.length).toEqual(3)
      expect(deletedStatusesInPastDay.length).toEqual(2)
      assert(
        ComAtprotoRepoStrongRef.isMain(deletedStatusesInPastDay[0]?.subject),
      )
      expect(deletedStatusesInPastDay[0]?.subject.uri).toEqual(
        sc.posts[sc.dids.bob][1].ref.uriStr,
      )
      assert(
        ComAtprotoAdminDefs.isRepoRef(deletedStatusesInPastDay[1]?.subject),
      )
      expect(deletedStatusesInPastDay[1]?.subject.did).toEqual(sc.dids.bob)
      expect(deletedStatusesBeforeYesterday.length).toEqual(0)
    })
  })
})
