import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { ComAtprotoModerationDefs, ids } from '@atproto/api'
import type { AtpAgent } from '@atproto/api'
import {
  type ModeratorClient,
  type SeedClient,
  TestNetwork,
  type TestOzone,
  basicSeed,
} from '@atproto/dev-env'
import { tools } from '../src/lexicons/index.js'
import { forSnapshot } from './_util.js'

describe('admin get multiple repos', () => {
  let network: TestNetwork
  let ozone: TestOzone
  let agent: AtpAgent
  let pdsAgent: AtpAgent
  let sc: SeedClient
  let modClient: ModeratorClient

  beforeAll(async () => {
    network = await TestNetwork.create({
      dbPostgresSchema: 'ozone_admin_get_repos',
    })
    ozone = network.ozone
    agent = ozone.getAgent()
    pdsAgent = network.pds.getAgent()
    sc = network.getSeedClient()
    modClient = ozone.getModClient()
    await basicSeed(sc)
    await pdsAgent.com.atproto.server.deactivateAccount(
      {},
      { encoding: 'application/json', headers: sc.getHeaders(sc.dids.dan) },
    )
    await network.processAll()
  })

  beforeEach(async () => {
    await network.processAll()
  })

  afterAll(async () => {
    await network?.close()
  })

  beforeAll(async () => {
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

  it('gets multiple repos by did', async () => {
    const { data } = await agent.tools.ozone.moderation.getRepos(
      { dids: [sc.dids.alice, sc.dids.bob, 'did:web:xyz'] },
      { headers: await ozone.modHeaders(ids.ToolsOzoneModerationGetRepos) },
    )

    expect(forSnapshot(data)).toMatchSnapshot()
  })

  it('redacts sensitive account fields for triage and verifier', async () => {
    const signature = { property: 'lastSigninIp', value: '192.0.2.42' }
    const account = {
      did: sc.dids.alice,
      handle: 'alice.test',
      indexedAt: '2026-12-03T12:00:00.000Z',
      email: 'private@example.com',
      inviteNote: 'private invitation note',
      threatSignatures: [signature],
    }
    using forwarded = vi
      .spyOn(ozone.ctx.pdsClient!, 'call')
      .mockResolvedValue({ infos: [account] })
    const getRepos = async (role: 'moderator' | 'triage') =>
      agent.tools.ozone.moderation.getRepos(
        { dids: [sc.dids.alice] },
        {
          headers: await ozone.modHeaders(
            ids.ToolsOzoneModerationGetRepos,
            role,
          ),
        },
      )
    const assertRedacted = async () => {
      const { data } = await getRepos('triage')
      expect(data.repos[0]).not.toHaveProperty('email')
      expect(data.repos[0]).not.toHaveProperty('inviteNote')
      expect(data.repos[0]).not.toHaveProperty('threatSignatures')
    }

    await assertRedacted()
    await ozone.getClient().call(
      tools.ozone.team.updateMember,
      { did: ozone.triageAccnt.did, role: tools.ozone.team.defs.RoleVerifier },
      {
        headers: await ozone.modHeaders(
          tools.ozone.team.updateMember.$lxm,
          'admin',
        ),
      },
    )
    try {
      await assertRedacted()
    } finally {
      await ozone.getClient().call(
        tools.ozone.team.updateMember,
        { did: ozone.triageAccnt.did, role: tools.ozone.team.defs.RoleTriage },
        {
          headers: await ozone.modHeaders(
            tools.ozone.team.updateMember.$lxm,
            'admin',
          ),
        },
      )
    }

    const { data } = await getRepos('moderator')
    expect(data.repos[0]).toMatchObject({
      email: account.email,
      inviteNote: account.inviteNote,
      threatSignatures: [signature],
    })
    expect(forwarded).toHaveBeenCalledTimes(3)
  })
})
