import { describe, expect } from 'vitest'
import { ComAtprotoModerationDefs, ids } from '@atproto/api'
import { usersSeed } from '@atproto/dev-env'
import { seedTest } from '@atproto/dev-infra/fixtures'
import { forSnapshot } from './_util.js'

const it = seedTest(async (sc) => {
  const { network } = sc
  const pdsAgent = network.pds.getAgent()
  const modClient = network.ozone.getModClient()
  await usersSeed(sc)
  await pdsAgent.com.atproto.server.deactivateAccount(
    {},
    { encoding: 'application/json', headers: sc.getHeaders(sc.dids.dan) },
  )
  await network.processAll()
  await modClient.emitEvent({
    event: { $type: 'tools.ozone.moderation.defs#modEventAcknowledge' },
    subject: {
      $type: 'com.atproto.admin.defs#repoRef',
      did: sc.dids.alice,
    },
  })
  await sc.createReport({
    reportedBy: sc.dids.bob,
    reasonType: ComAtprotoModerationDefs.REASONSPAM,
    subject: {
      $type: 'com.atproto.admin.defs#repoRef',
      did: sc.dids.alice,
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

describe('admin get multiple repos', () => {
  it.beforeEach(async ({ network }) => {
    await network.processAll()
  })

  it('gets multiple repos by did', async ({ network, sc }) => {
    const { ozone } = network
    const agent = ozone.getAgent()
    const { data } = await agent.tools.ozone.moderation.getRepos(
      { dids: [sc.dids.alice, sc.dids.bob, 'did:web:xyz'] },
      { headers: await ozone.modHeaders(ids.ToolsOzoneModerationGetRepos) },
    )

    expect(forSnapshot(data)).toMatchSnapshot()
  })
})
