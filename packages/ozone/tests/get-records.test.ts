import { describe, expect } from 'vitest'
import { ComAtprotoModerationDefs, ids } from '@atproto/api'
import { postsSeed } from '@atproto/dev-env'
import { ozoneTestWithSeed } from './_fixtures.js'
import { forSnapshot } from './_util.js'

const it = ozoneTestWithSeed(async (sc) => {
  await postsSeed(sc)
  const { network } = sc
  const modClient = network.ozone.getModClient()
  await sc.createReport({
    reportedBy: sc.dids.bob,
    reasonType: ComAtprotoModerationDefs.REASONSPAM,
    subject: {
      $type: 'com.atproto.repo.strongRef',
      uri: sc.posts[sc.dids.alice][0].ref.uriStr,
      cid: sc.posts[sc.dids.alice][0].ref.cidStr,
    },
  })
  await sc.createReport({
    reportedBy: sc.dids.carol,
    reasonType: ComAtprotoModerationDefs.REASONOTHER,
    reason: 'defamation',
    subject: {
      $type: 'com.atproto.repo.strongRef',
      uri: sc.posts[sc.dids.alice][0].ref.uriStr,
      cid: sc.posts[sc.dids.alice][0].ref.cidStr,
    },
  })
  await modClient.emitEvent({
    event: { $type: 'tools.ozone.moderation.defs#modEventTakedown' },
    subject: {
      $type: 'com.atproto.repo.strongRef',
      uri: sc.posts[sc.dids.alice][0].ref.uriStr,
      cid: sc.posts[sc.dids.alice][0].ref.cidStr,
    },
  })
  await network.bsky.ctx.dataplane.takedownRecord({
    recordUri: sc.posts[sc.dids.alice][0].ref.uriStr,
  })
})

describe('admin get records view', () => {
  it.beforeEach(async ({ network }) => {
    await network.processAll()
  })

  it('get multiple records by uris', async ({ network, sc }) => {
    const { ozone } = network
    const agent = ozone.getAgent()
    const { data } = await agent.tools.ozone.moderation.getRecords(
      {
        uris: [
          sc.posts[sc.dids.alice][0].ref.uriStr,
          sc.posts[sc.dids.bob][0].ref.uriStr,
          //     create a uri for a non-existent collection
          sc.posts[sc.dids.bob][0].ref.uriStr.replace('.post', '.test'),
        ],
      },
      { headers: await ozone.modHeaders(ids.ToolsOzoneModerationGetRecords) },
    )

    expect(forSnapshot(data)).toMatchSnapshot()
  })
})
