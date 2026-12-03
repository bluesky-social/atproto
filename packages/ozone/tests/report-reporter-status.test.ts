import { beforeAll, describe, expect, it } from 'vitest'
import { ComAtprotoModerationDefs } from '@atproto/api'
import {
  type ModeratorClient,
  type SeedClient,
  TestNetwork,
  postsSeed,
} from '@atproto/dev-env'

describe('reporter status validation', () => {
  let network: TestNetwork
  let sc: SeedClient
  let modClient: ModeratorClient

  beforeAll(async () => {
    await using stack = new AsyncDisposableStack()
    network = stack.use(
      await TestNetwork.create({
        dbPostgresSchema: 'ozone_report_reporter_status',
      }),
    )
    sc = network.getSeedClient()
    modClient = network.ozone.getModClient()
    await postsSeed(sc)
    await network.processAll()
    const cleanup = stack.move()
    return () => cleanup.disposeAsync()
  })

  const getCarolPostSubject = () => ({
    $type: 'com.atproto.repo.strongRef',
    uri: sc.posts[sc.dids.carol][0].ref.uriStr,
    cid: sc.posts[sc.dids.carol][0].ref.cidStr,
  })

  it('accepts reports from an account that has a takendown record', async () => {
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
        subject: getCarolPostSubject(),
      }),
    ).resolves.toMatchObject({
      reasonType: ComAtprotoModerationDefs.REASONMISLEADING,
    })
  })

  it('accepts an appeal while another record has a pending appeal', async () => {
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

  it('rejects reports from a takendown account', async () => {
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
        subject: getCarolPostSubject(),
      }),
    ).rejects.toMatchObject({
      error: 'AccountTakedown',
      message: 'Report not accepted from takendown account',
    })
  })
})
