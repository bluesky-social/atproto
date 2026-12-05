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
      $type: 'com.atproto.admin.defs#repoRef',
      did: sc.dids.alice,
    },
  })
  await modClient.emitEvent({
    event: { $type: 'tools.ozone.moderation.defs#modEventTakedown' },
    subject: {
      $type: 'com.atproto.admin.defs#repoRef',
      did: sc.dids.alice,
    },
  })
})

describe('admin get multiple subjects with all relevant details', () => {
  it.beforeEach(async ({ network }) => {
    await network.processAll()
  })

  it('gets multiple subjects with records', async ({ network, sc }) => {
    const { ozone } = network
    const agent = ozone.getAgent()
    const {
      data: { subjects },
    } = await agent.tools.ozone.moderation.getSubjects(
      { subjects: [sc.dids.alice, sc.posts[sc.dids.alice][0].ref.uriStr] },
      { headers: await ozone.modHeaders(ids.ToolsOzoneModerationGetSubjects) },
    )

    expect(forSnapshot(subjects)).toMatchSnapshot()
  })
})
