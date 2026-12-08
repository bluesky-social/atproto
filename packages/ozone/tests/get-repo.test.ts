import { describe, expect } from 'vitest'
import { ComAtprotoModerationDefs, ids } from '@atproto/api'
import { usersSeed } from '@atproto/dev-env'
import { ozoneTestWithSeed } from './_fixtures.js'
import { forSnapshot } from './_util.js'

const it = ozoneTestWithSeed(async (sc) => {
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

describe('admin get repo view', () => {
  it.beforeEach(async ({ network }) => {
    await network.processAll()
  })

  it('gets a repo by did, even when taken down.', async ({ network, sc }) => {
    const { ozone } = network
    const agent = ozone.getAgent()
    const result = await agent.api.tools.ozone.moderation.getRepo(
      { did: sc.dids.alice },
      { headers: await ozone.modHeaders(ids.ToolsOzoneModerationGetRepo) },
    )
    expect(forSnapshot(result.data)).toMatchSnapshot()
  })

  it('does not include private account info for triage mods.', async ({
    network,
    sc,
  }) => {
    const { ozone } = network
    const agent = ozone.getAgent()
    const { data: admin } = await agent.api.tools.ozone.moderation.getRepo(
      { did: sc.dids.bob },
      { headers: await ozone.modHeaders(ids.ToolsOzoneModerationGetRepo) },
    )
    const { data: moderator } = await agent.api.tools.ozone.moderation.getRepo(
      { did: sc.dids.bob },
      {
        headers: await ozone.modHeaders(
          ids.ToolsOzoneModerationGetRepo,
          'moderator',
        ),
      },
    )
    const { data: triage } = await agent.api.tools.ozone.moderation.getRepo(
      { did: sc.dids.bob },
      {
        headers: await ozone.modHeaders(
          ids.ToolsOzoneModerationGetRepo,
          'triage',
        ),
      },
    )
    expect(admin.email).toEqual('bob@test.com')
    expect(moderator.email).toEqual('bob@test.com')
    expect(admin).not.toHaveProperty('invites')
    expect(admin.invitesDisabled).toBe(false)

    const expected = { ...admin }
    for (const field of [
      'email',
      'invitedBy',
      'invites',
      'invitesDisabled',
      'inviteNote',
      'threatSignatures',
    ] as const) {
      delete expected[field]
      expect(triage).not.toHaveProperty(field)
    }
    expect(triage).toEqual(expected)
  })

  it('includes emailConfirmedAt timestamp', async ({ network, sc }) => {
    const { ozone } = network
    const agent = ozone.getAgent()
    const pdsAgent = network.pds.getAgent()
    const { data: beforeEmailVerification } =
      await agent.api.tools.ozone.moderation.getRepo(
        { did: sc.dids.bob },
        { headers: await ozone.modHeaders(ids.ToolsOzoneModerationGetRepo) },
      )

    expect(beforeEmailVerification.emailConfirmedAt).toBeUndefined()
    const timestampBeforeVerification = Date.now()
    const bobsAccount = sc.accounts[sc.dids.bob]
    const verificationToken =
      await network.pds.ctx.accountManager.createEmailToken(
        sc.dids.bob,
        'confirm_email',
      )
    await pdsAgent.api.com.atproto.server.confirmEmail(
      { email: bobsAccount.email, token: verificationToken },
      {
        encoding: 'application/json',

        headers: sc.getHeaders(sc.dids.bob),
      },
    )
    const { data: afterEmailVerification } =
      await agent.api.tools.ozone.moderation.getRepo(
        { did: sc.dids.bob },
        { headers: await ozone.modHeaders(ids.ToolsOzoneModerationGetRepo) },
      )

    expect(afterEmailVerification.emailConfirmedAt).toBeTruthy()
    expect(
      new Date(afterEmailVerification.emailConfirmedAt as string).getTime(),
    ).toBeGreaterThan(timestampBeforeVerification)
  })

  it('returns deactivation state', async ({ network, sc }) => {
    const { ozone } = network
    const agent = ozone.getAgent()
    const res = await agent.api.tools.ozone.moderation.getRepo(
      { did: sc.dids.dan },
      { headers: await ozone.modHeaders(ids.ToolsOzoneModerationGetRepo) },
    )

    expect(res.data.deactivatedAt).toBeDefined()
  })

  it('fails when repo does not exist.', async ({ network }) => {
    const { ozone } = network
    const agent = ozone.getAgent()
    const promise = agent.api.tools.ozone.moderation.getRepo(
      { did: 'did:plc:doesnotexist' },
      { headers: await ozone.modHeaders(ids.ToolsOzoneModerationGetRepo) },
    )
    await expect(promise).rejects.toThrow('Repo not found')
  })
})
