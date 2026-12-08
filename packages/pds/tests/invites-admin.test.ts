import { describe, expect } from 'vitest'
import { randomStr } from '@atproto/crypto'
import { noAppViewTestWithSeed } from './_fixtures.js'

const it = noAppViewTestWithSeed(async (sc) => {
  const { network } = sc
  const agent = network.pds.getAgent()
  const adminCode = await agent.api.com.atproto.server.createInviteCode(
    { useCount: 10 },
    { encoding: 'application/json', headers: network.pds.adminAuthHeaders() },
  )

  await sc.createAccount('alice', {
    handle: 'alice.test',
    email: 'alice@test.com',
    password: 'alice',
    inviteCode: adminCode.data.code,
  })
  await sc.createAccount('bob', {
    handle: 'bob.test',
    email: 'bob@test.com',
    password: 'bob',
    inviteCode: adminCode.data.code,
  })
  await sc.createAccount('carol', {
    handle: 'carol.test',
    email: 'carol@test.com',
    password: 'carol',
    inviteCode: adminCode.data.code,
  })

  const { alice, bob } = sc.dids

  const aliceCodes = await agent.api.com.atproto.server.getAccountInviteCodes(
    {},
    { headers: sc.getHeaders(alice) },
  )
  await agent.api.com.atproto.server.getAccountInviteCodes(
    {},
    { headers: sc.getHeaders(bob) },
  )
  await agent.api.com.atproto.server.createInviteCode(
    { useCount: 5, forAccount: alice },
    { encoding: 'application/json', headers: network.pds.adminAuthHeaders() },
  )
  await agent.api.com.atproto.admin.disableInviteCodes(
    { codes: [adminCode.data.code], accounts: [bob] },
    { encoding: 'application/json', headers: network.pds.adminAuthHeaders() },
  )

  const useCode = async (code: string) => {
    const name = randomStr(8, 'base32')
    await agent.api.com.atproto.server.createAccount({
      handle: `${name}.test`,
      email: `${name}@test.com`,
      password: name,
      inviteCode: code,
    })
  }

  await useCode(aliceCodes.data.codes[0].code)
  await useCode(aliceCodes.data.codes[1].code)
}).extend(
  'networkOptions',
  { scope: 'file' },
  {
    pds: {
      inviteRequired: true,
      inviteInterval: 1,
    },
  },
)

describe('pds admin invite views', () => {
  it('includes invite history in batch account views when invites are required', async ({
    network,
    sc,
  }) => {
    const agent = network.pds.getAgent()
    const { data } = await agent.com.atproto.admin.getAccountInfos(
      { dids: [sc.dids.alice] },
      { headers: network.pds.adminAuthHeaders() },
    )
    expect(data.infos).toHaveLength(1)
    expect(data.infos[0].invites?.length).toBeGreaterThan(0)
    expect(data.infos[0].invitedBy?.available).toBe(10)
  })

  it('gets a list of invite codes by recency', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const result = await agent.api.com.atproto.admin.getInviteCodes(
      {},
      { headers: network.pds.adminAuthHeaders() },
    )
    let lastDate = result.data.codes[0].createdAt
    for (const code of result.data.codes) {
      expect(code.createdAt <= lastDate).toBeTruthy()
      lastDate = code.createdAt
    }
    expect(result.data.codes.length).toBe(12)
    expect(result.data.codes[0]).toMatchObject({
      available: 5,
      disabled: false,
      forAccount: alice,
      createdBy: 'admin',
    })
    expect(result.data.codes[0].uses.length).toBe(0)
    expect(result.data.codes.at(-1)).toMatchObject({
      available: 10,
      disabled: true,
      forAccount: 'admin',
      createdBy: 'admin',
    })
    expect(result.data.codes.at(-1)?.uses.length).toBe(3)
  })

  it('paginates by recency', async ({ network }) => {
    const agent = network.pds.getAgent()
    const full = await agent.api.com.atproto.admin.getInviteCodes(
      {},
      { headers: network.pds.adminAuthHeaders() },
    )
    const first = await agent.api.com.atproto.admin.getInviteCodes(
      { limit: 5 },
      { headers: network.pds.adminAuthHeaders() },
    )
    const second = await agent.api.com.atproto.admin.getInviteCodes(
      { cursor: first.data.cursor },
      { headers: network.pds.adminAuthHeaders() },
    )
    const combined = [...first.data.codes, ...second.data.codes]
    expect(combined).toEqual(full.data.codes)
  })

  it('gets a list of invite codes by usage', async ({ network }) => {
    const agent = network.pds.getAgent()
    const result = await agent.api.com.atproto.admin.getInviteCodes(
      { sort: 'usage' },
      { headers: network.pds.adminAuthHeaders() },
    )
    let lastUseCount = result.data.codes[0].uses.length
    for (const code of result.data.codes) {
      expect(code.uses.length).toBeLessThanOrEqual(lastUseCount)
      lastUseCount = code.uses.length
    }
    expect(result.data.codes[0]).toMatchObject({
      available: 10,
      disabled: true,
      forAccount: 'admin',
      createdBy: 'admin',
    })
    expect(result.data.codes[0].uses.length).toBe(3)
  })

  it('paginates by usage', async ({ network }) => {
    const agent = network.pds.getAgent()
    const full = await agent.api.com.atproto.admin.getInviteCodes(
      { sort: 'usage' },
      { headers: network.pds.adminAuthHeaders() },
    )
    const first = await agent.api.com.atproto.admin.getInviteCodes(
      { sort: 'usage', limit: 5 },
      { headers: network.pds.adminAuthHeaders() },
    )
    const second = await agent.api.com.atproto.admin.getInviteCodes(
      { sort: 'usage', cursor: first.data.cursor },
      { headers: network.pds.adminAuthHeaders() },
    )
    const combined = [...first.data.codes, ...second.data.codes]
    expect(combined).toEqual(full.data.codes)
  })

  it('hydrates invites into admin.getAccountInfo', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const aliceView = await agent.api.com.atproto.admin.getAccountInfo(
      { did: alice },
      { headers: network.pds.adminAuthHeaders() },
    )
    expect(aliceView.data.invitedBy?.available).toBe(10)
    expect(aliceView.data.invitedBy?.uses.length).toBe(3)
    expect(aliceView.data.invites?.length).toBe(6)
  })

  it('disables an account from getting additional invite codes', async ({
    network,
    sc,
  }) => {
    const agent = network.pds.getAgent()
    const { carol } = sc.dids
    await agent.api.com.atproto.admin.disableAccountInvites(
      { account: carol },
      { encoding: 'application/json', headers: network.pds.adminAuthHeaders() },
    )

    const repoRes = await agent.api.com.atproto.admin.getAccountInfo(
      { did: carol },
      { headers: network.pds.adminAuthHeaders() },
    )
    expect(repoRes.data.invitesDisabled).toBe(true)

    const invRes = await agent.api.com.atproto.server.getAccountInviteCodes(
      {},
      { headers: sc.getHeaders(carol) },
    )
    expect(invRes.data.codes.length).toBe(0)
  })

  it('allows setting reason when enabling and disabling invite codes', async ({
    network,
    sc,
  }) => {
    const agent = network.pds.getAgent()
    const { carol } = sc.dids
    await agent.api.com.atproto.admin.enableAccountInvites(
      { account: carol },
      { encoding: 'application/json', headers: network.pds.adminAuthHeaders() },
    )

    const afterEnable = await agent.api.com.atproto.admin.getAccountInfo(
      { did: carol },
      { headers: network.pds.adminAuthHeaders() },
    )
    expect(afterEnable.data.invitesDisabled).toBe(false)

    await agent.api.com.atproto.admin.disableAccountInvites(
      { account: carol },
      { encoding: 'application/json', headers: network.pds.adminAuthHeaders() },
    )

    const afterDisable = await agent.api.com.atproto.admin.getAccountInfo(
      { did: carol },
      { headers: network.pds.adminAuthHeaders() },
    )
    expect(afterDisable.data.invitesDisabled).toBe(true)
  })

  it('creates codes in the background but disables them', async ({
    network,
    sc,
  }) => {
    const { carol } = sc.dids
    const res = await network.pds.ctx.accountManager.db.db
      .selectFrom('invite_code')
      .where('forAccount', '=', carol)
      .selectAll()
      .execute()
    expect(res.length).toBe(5)
    expect(res.every((row) => row.disabled === 1))
  })

  it('re-enables an accounts invites', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { carol } = sc.dids
    await agent.api.com.atproto.admin.enableAccountInvites(
      { account: carol },
      { encoding: 'application/json', headers: network.pds.adminAuthHeaders() },
    )

    const repoRes = await agent.api.com.atproto.admin.getAccountInfo(
      { did: carol },
      { headers: network.pds.adminAuthHeaders() },
    )
    expect(repoRes.data.invitesDisabled).toBe(false)

    const invRes = await agent.api.com.atproto.server.getAccountInviteCodes(
      {},
      { headers: sc.getHeaders(carol) },
    )
    expect(invRes.data.codes.length).toBeGreaterThan(0)
  })
})
