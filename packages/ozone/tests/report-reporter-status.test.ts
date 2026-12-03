import { describe, expect } from 'vitest'
import { ComAtprotoModerationDefs } from '@atproto/api'
import type { SeedClient } from '@atproto/dev-env'
import { postsTest } from '@atproto/dev-infra/fixtures'

const it = postsTest

const getCarolPostSubject = (sc: SeedClient) => ({
  $type: 'com.atproto.repo.strongRef',
  uri: sc.posts[sc.dids.carol][0].ref.uriStr,
  cid: sc.posts[sc.dids.carol][0].ref.cidStr,
})

describe('reporter status validation', () => {
  it('accepts reports from an account that has a takendown record', async ({
    network,
    sc,
  }) => {
    const modClient = network.ozone.getModClient()
    // Take down one of alice's posts, creating a record-level subject status
    // with takendown=true while her account remains in good standing
    await modClient.performTakedown({
      subject: {
        $type: 'com.atproto.repo.strongRef',
        uri: sc.posts[sc.dids.alice][0].ref.uriStr,
        cid: sc.posts[sc.dids.alice][0].ref.cidStr,
      },
    })

    await expect(
      sc.createReport({
        reportedBy: sc.dids.alice,
        reasonType: ComAtprotoModerationDefs.REASONMISLEADING,
        reason: 'lies!',
        subject: getCarolPostSubject(sc),
      }),
    ).resolves.toMatchObject({
      reasonType: ComAtprotoModerationDefs.REASONMISLEADING,
    })
  })

  it('accepts an appeal while another record has a pending appeal', async ({
    network,
    sc,
  }) => {
    const modClient = network.ozone.getModClient()
    // Appeal the record takedown from the previous test, leaving a pending
    // appeal on that record's subject status
    await expect(
      sc.createReport({
        reportedBy: sc.dids.alice,
        reasonType: ComAtprotoModerationDefs.REASONAPPEAL,
        reason: 'that takedown was wrong',
        subject: {
          $type: 'com.atproto.repo.strongRef',
          uri: sc.posts[sc.dids.alice][0].ref.uriStr,
          cid: sc.posts[sc.dids.alice][0].ref.cidStr,
        },
      }),
    ).resolves.toMatchObject({
      reasonType: ComAtprotoModerationDefs.REASONAPPEAL,
    })

    // A pending appeal on one record must not block appealing another
    await modClient.performTakedown({
      subject: {
        $type: 'com.atproto.repo.strongRef',
        uri: sc.posts[sc.dids.alice][1].ref.uriStr,
        cid: sc.posts[sc.dids.alice][1].ref.cidStr,
      },
    })

    await expect(
      sc.createReport({
        reportedBy: sc.dids.alice,
        reasonType: ComAtprotoModerationDefs.REASONAPPEAL,
        reason: 'this one too',
        subject: {
          $type: 'com.atproto.repo.strongRef',
          uri: sc.posts[sc.dids.alice][1].ref.uriStr,
          cid: sc.posts[sc.dids.alice][1].ref.cidStr,
        },
      }),
    ).resolves.toMatchObject({
      reasonType: ComAtprotoModerationDefs.REASONAPPEAL,
    })
  })

  it('rejects reports from a takendown account', async ({ network, sc }) => {
    const modClient = network.ozone.getModClient()
    await modClient.performTakedown({
      subject: {
        $type: 'com.atproto.admin.defs#repoRef',
        did: sc.dids.bob,
      },
    })

    await expect(
      sc.createReport({
        reportedBy: sc.dids.bob,
        reasonType: ComAtprotoModerationDefs.REASONMISLEADING,
        reason: 'lies!',
        subject: getCarolPostSubject(sc),
      }),
    ).rejects.toMatchObject({
      error: 'AccountTakedown',
      message: 'Report not accepted from takendown account',
    })
  })
})
