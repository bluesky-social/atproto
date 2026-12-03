import assert from 'node:assert'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { ToolsOzoneModerationDefs } from '@atproto/api'
import {
  type ModeratorClient,
  type SeedClient,
  TestNetwork,
  postsSeed,
} from '@atproto/dev-env'
import { UpstreamHttpError } from '../src/util.js'
import { forSnapshot, identity } from './_util.js'

describe('blob divert', () => {
  let network: TestNetwork
  let sc: SeedClient
  let modClient: ModeratorClient

  beforeAll(async () => {
    await using stack = new AsyncDisposableStack()
    network = stack.use(
      await TestNetwork.create({
        dbPostgresSchema: 'ozone_blob_divert_test',
        ozone: {
          blobDivertUrl: `https://blob-report.com`,
          blobDivertAdminPassword: 'test-auth-token',
        },
      }),
    )
    sc = network.getSeedClient()
    modClient = network.ozone.getModClient()
    await postsSeed(sc)
    await network.processAll()
    const cleanup = stack.move()
    return () => cleanup.disposeAsync()
  })

  const mockReportServiceResponse = (succeeds: boolean) => {
    const blobDiverter = network.ozone.ctx.blobDiverter
    assert(blobDiverter)
    return vi.spyOn(blobDiverter, 'uploadBlob').mockImplementation(async () => {
      if (!succeeds) {
        // A status-less UpstreamHttpError is what retryHttp always retries
        throw new UpstreamHttpError(undefined, 'upload failed')
      }
    })
  }

  const getSubject = () => ({
    $type: 'com.atproto.repo.strongRef',
    uri: sc.posts[sc.dids.carol][0].ref.uriStr,
    cid: sc.posts[sc.dids.carol][0].ref.cidStr,
  })

  const getImages = () => sc.posts[sc.dids.carol][0].images

  const emitDivertEvent = async () =>
    modClient.emitEvent(
      {
        subject: getSubject(),
        // @ts-expect-error "tools.ozone.moderation.defs#modEventDivert" is not part of the event open union
        event: identity<ToolsOzoneModerationDefs.ModEventDivert>({
          $type: 'tools.ozone.moderation.defs#modEventDivert',
          comment: 'Diverting for test',
        }),
        createdBy: sc.dids.alice,
        subjectBlobCids: getImages().map((img) => img.image.ref.toString()),
      },
      'moderator',
    )

  it('fails and keeps attempt count when report service fails to accept upload.', async () => {
    // Simulate failure to fail upload
    using reportServiceRequest = mockReportServiceResponse(false)

    await expect(emitDivertEvent()).rejects.toThrow('Failed to process blobs')

    // 1 initial attempt + 3 retries
    expect(reportServiceRequest).toHaveBeenCalledTimes(getImages().length * 4)
  })

  it('sends blobs to configured divert service and marks divert date', async () => {
    // Simulate success to accept upload
    using reportServiceRequest = mockReportServiceResponse(true)

    const divertEvent = await emitDivertEvent()

    expect(reportServiceRequest).toHaveBeenCalledTimes(getImages().length)
    expect(forSnapshot(divertEvent)).toMatchSnapshot()

    const { subjectStatuses } = await modClient.queryStatuses({
      subject: getSubject().uri,
    })

    expect(subjectStatuses[0].takendown).toBe(true)

    const event = await modClient.getEvent(divertEvent.id)
    expect(forSnapshot(event)).toMatchSnapshot()
  })
})
