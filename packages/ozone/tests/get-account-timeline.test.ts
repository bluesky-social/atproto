import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ComAtprotoModerationDefs, ids } from '@atproto/api'
import type AtpAgent from '@atproto/api'
import {
  type ModeratorClient,
  type SeedClient,
  TestNetwork,
  basicSeed,
} from '@atproto/dev-env'
import { tools } from '../src/lexicons/index.js'
import { forSnapshot } from './_util.js'

describe('account timeline', () => {
  let network: TestNetwork
  let sc: SeedClient
  let modClient: ModeratorClient
  let agent: AtpAgent

  beforeAll(async () => {
    network = await TestNetwork.create({
      dbPostgresSchema: 'ozone_account_timeline_test',
    })
    sc = network.getSeedClient()
    agent = network.ozone.getAgent()
    modClient = network.ozone.getModClient()
    await basicSeed(sc)

    // Trigger some moderation events
    await Promise.all([
      sc.createReport({
        subject: {
          $type: 'com.atproto.admin.defs#repoRef',
          did: sc.dids.alice,
        },
        reasonType: ComAtprotoModerationDefs.REASONSPAM,
        reportedBy: sc.dids.bob,
      }),
      sc.createReport({
        subject: {
          $type: 'com.atproto.admin.defs#repoRef',
          did: sc.dids.alice,
        },
        reasonType: ComAtprotoModerationDefs.REASONSPAM,
        reportedBy: sc.dids.carol,
      }),
      sc.createReport({
        subject: {
          $type: 'com.atproto.repo.strongRef',
          uri: sc.posts[sc.dids.alice][0].ref.uriStr,
          cid: sc.posts[sc.dids.alice][0].ref.cidStr,
        },
        reasonType: ComAtprotoModerationDefs.REASONSPAM,
        reportedBy: sc.dids.bob,
      }),
    ])
    await modClient.performTakedown({
      subject: {
        $type: 'com.atproto.admin.defs#repoRef',
        did: sc.dids.alice,
      },
    })
    await network.processAll()
  })

  afterAll(async () => {
    await network?.close()
  })

  it('Returns entire timeline of events for a given account', async () => {
    const getAccountTimeline = async (did: string) =>
      agent.tools.ozone.moderation.getAccountTimeline(
        { did },
        {
          headers: await network.ozone.modHeaders(
            ids.ToolsOzoneModerationGetAccountTimeline,
          ),
        },
      )

    using forwarded = vi.spyOn(network.ozone.ctx.pdsClient!, 'call')
    const {
      data: { timeline },
    } = await getAccountTimeline(sc.dids.alice)

    expect(forSnapshot(timeline[0].summary)).toMatchSnapshot()
    expect(forwarded).toHaveBeenCalledWith(
      tools.ozone.hosting.getAccountHistory,
      { did: sc.dids.alice, cursor: undefined },
      expect.anything(),
    )
  })

  it('skips trusted account-history reads for triage and verifier', async () => {
    using forwarded = vi.spyOn(network.ozone.ctx.pdsClient!, 'call')
    const getTimeline = async () =>
      agent.tools.ozone.moderation.getAccountTimeline(
        { did: sc.dids.alice },
        {
          headers: await network.ozone.modHeaders(
            ids.ToolsOzoneModerationGetAccountTimeline,
            'triage',
          ),
        },
      )

    expect((await getTimeline()).success).toBe(true)
    expect(forwarded).not.toHaveBeenCalled()

    await network.ozone.getClient().call(
      tools.ozone.team.updateMember,
      {
        did: network.ozone.triageAccnt.did,
        role: tools.ozone.team.defs.RoleVerifier,
      },
      {
        headers: await network.ozone.modHeaders(
          tools.ozone.team.updateMember.$lxm,
          'admin',
        ),
      },
    )
    try {
      expect((await getTimeline()).success).toBe(true)
      expect(forwarded).not.toHaveBeenCalled()
    } finally {
      await network.ozone.getClient().call(
        tools.ozone.team.updateMember,
        {
          did: network.ozone.triageAccnt.did,
          role: tools.ozone.team.defs.RoleTriage,
        },
        {
          headers: await network.ozone.modHeaders(
            tools.ozone.team.updateMember.$lxm,
            'admin',
          ),
        },
      )
    }
  })
})
