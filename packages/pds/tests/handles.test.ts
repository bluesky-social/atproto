import dns from 'node:dns/promises'
import { syncBuiltinESMExports } from 'node:module'
import { describe, expect, vi } from 'vitest'
import type { SeedClient, TestNetworkNoAppView } from '@atproto/dev-env'
import { noAppViewTest, seedTest } from '@atproto/dev-infra/fixtures'
import { IdResolver } from '@atproto/identity'
import type { AtIdentifierString } from '@atproto/syntax'
import basicSeed from './seeds/basic.js'

const it = seedTest(basicSeed, noAppViewTest)
  .extend(
    'resolveTxt',
    { scope: 'file', auto: true },
    ({ sc }, { onCleanup }) => {
      const { alice, bob } = sc.dids
      // @NOTE The PDS (dist, loaded natively) imports node:dns/promises outside
      // vitest's module graph, so vi.mock can't reach it. Patch the builtin's
      // shared exports object and sync its ESM bindings instead.
      const resolveTxt = vi
        .spyOn(dns, 'resolveTxt')
        .mockImplementation(async (hostname) => {
          if (hostname === '_atproto.alice.external') return [[`did=${alice}`]]
          if (hostname === '_atproto.bob.external') return [[`did=${bob}`]]
          return []
        })
      syncBuiltinESMExports()
      onCleanup(() => {
        resolveTxt.mockRestore()
        syncBuiltinESMExports()
      })
      return resolveTxt
    },
  )
  .extend('idResolver', { scope: 'file' }, ({ network }) => {
    const ctx = network.pds.ctx
    return new IdResolver({
      plcUrl: ctx.cfg.identity.plcUrl,
      fetch: globalThis.fetch,
    })
  })

const tryHandle = async (
  network: TestNetworkNoAppView,
  sc: SeedClient,
  handle: string,
) => {
  const agent = network.pds.getAgent()
  await agent.com.atproto.identity.updateHandle(
    { handle },
    { headers: sc.getHeaders(sc.dids.alice), encoding: 'application/json' },
  )
}

const getHandleFromDb = async (
  network: TestNetworkNoAppView,
  did: AtIdentifierString,
): Promise<string | undefined> => {
  const res = await network.pds.ctx.accountManager.getAccount(did)
  return res?.handle ?? undefined
}

describe('handles', () => {
  const newHandle = 'alice2.test'

  it('resolves handles', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const res = await agent.api.com.atproto.identity.resolveHandle({
      handle: 'alice.test',
    })
    expect(res.data.did).toBe(alice)
  })
  it('does not resolve unknown handles', async ({ network }) => {
    const agent = network.pds.getAgent()
    const promise = agent.api.com.atproto.identity.resolveHandle({
      handle: 'john.test',
    })
    await expect(promise).rejects.toMatchObject({
      error: 'HandleNotFound',
      message: 'Unable to resolve handle',
    })
  })

  it('resolves non-normalize handles', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const res = await agent.api.com.atproto.identity.resolveHandle({
      handle: 'aLicE.tEst',
    })
    expect(res.data.did).toBe(alice)
  })

  it('allows a user to change their handle', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    await agent.api.com.atproto.identity.updateHandle(
      { handle: newHandle },
      { headers: sc.getHeaders(alice), encoding: 'application/json' },
    )
    const attemptOld = agent.api.com.atproto.identity.resolveHandle({
      handle: 'alice.test',
    })
    await expect(attemptOld).rejects.toThrow('Unable to resolve handle')
    const attemptNew = await agent.api.com.atproto.identity.resolveHandle({
      handle: newHandle,
    })
    expect(attemptNew.data.did).toBe(alice)
  })

  it('updates their did document', async ({ sc, idResolver }) => {
    const { alice } = sc.dids
    const data = await idResolver.did.resolveAtprotoData(alice)
    expect(data.handle).toBe(newHandle)
  })

  it('allows a user to login with their new handle', async ({
    network,
    sc,
  }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const res = await agent.api.com.atproto.server.createSession({
      identifier: newHandle,
      password: sc.accounts[alice].password,
    })
    sc.accounts[alice].accessJwt = res.data.accessJwt
    sc.accounts[alice].refreshJwt = res.data.refreshJwt
  })

  it('does not allow taking a handle that already exists', async ({
    network,
    sc,
  }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const attempt = agent.api.com.atproto.identity.updateHandle(
      { handle: 'Bob.test' },
      { headers: sc.getHeaders(alice), encoding: 'application/json' },
    )
    await expect(attempt).rejects.toThrow('Handle already taken: bob.test')
  })

  it('handle updates are idempotent', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { bob } = sc.dids
    await agent.api.com.atproto.identity.updateHandle(
      { handle: 'Bob.test' },
      { headers: sc.getHeaders(bob), encoding: 'application/json' },
    )
  })

  it('if handle update fails, it does not update their did document', async ({
    sc,
    idResolver,
  }) => {
    const { alice } = sc.dids
    const data = await idResolver.did.resolveAtprotoData(alice)
    expect(data.handle).toBe(newHandle)
  })

  it('disallows handles that do not resolve to a DID', async ({
    network,
    sc,
  }) => {
    await expect(tryHandle(network, sc, 'john.bsky.io')).rejects.toThrow(
      'External handle did not resolve to DID',
    )
  })

  it('validates input through lexicon schema', async ({ network, sc }) => {
    for (const invalidHandle of [
      'did:john',
      'jo_hn.test',
      'jo!hn.test',
      'jo%hn.test',
      'jo&hn.test',
      'jo*hn.test',
      'jo|hn.test',
      'jo:hn.test',
      'jo/hn.test',
    ]) {
      await expect(tryHandle(network, sc, invalidHandle)).rejects.toMatchObject(
        {
          error: 'InvalidRequest',
          message: expect.stringContaining('handle'),
        },
      )
    }
  })

  it('applies PDS specific handle length constraints', async ({
    network,
    sc,
  }) => {
    await expect(tryHandle(network, sc, 'j.test')).rejects.toMatchObject({
      error: 'InvalidHandle',
      message: 'Handle too short',
    })
    await expect(
      tryHandle(network, sc, 'jayromy-johnber12345678910.test'),
    ).rejects.toMatchObject({
      error: 'InvalidHandle',
      message: 'Handle too long',
    })
  })

  it('disallows reserved handles', async ({ network, sc }) => {
    await expect(tryHandle(network, sc, 'about.test')).rejects.toMatchObject({
      error: 'HandleNotAvailable',
      message: 'Reserved handle',
    })
    await expect(tryHandle(network, sc, 'atp.test')).rejects.toMatchObject({
      error: 'HandleNotAvailable',
      message: 'Reserved handle',
    })
  })

  it('allows updating to a dns handles', async ({
    network,
    sc,
    idResolver,
    resolveTxt,
  }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    await agent.api.com.atproto.identity.updateHandle(
      {
        handle: 'alice.external',
      },
      { headers: sc.getHeaders(alice), encoding: 'application/json' },
    )
    expect(resolveTxt).toHaveBeenCalledWith('_atproto.alice.external')
    const dbHandle = await getHandleFromDb(network, alice)
    expect(dbHandle).toBe('alice.external')

    const data = await idResolver.did.resolveAtprotoData(alice)
    expect(data.handle).toBe('alice.external')
  })

  it('does not allow updating to an invalid dns handle', async ({
    network,
    sc,
  }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const attempt = agent.api.com.atproto.identity.updateHandle(
      {
        handle: 'bob.external',
      },
      { headers: sc.getHeaders(alice), encoding: 'application/json' },
    )
    await expect(attempt).rejects.toThrow(
      'External handle did not resolve to DID',
    )

    const attempt2 = agent.api.com.atproto.identity.updateHandle(
      {
        handle: 'noexist.external',
      },
      { headers: sc.getHeaders(alice), encoding: 'application/json' },
    )
    await expect(attempt2).rejects.toThrow(
      'External handle did not resolve to DID',
    )

    const dbHandle = await getHandleFromDb(network, alice)
    expect(dbHandle).toBe('alice.external')
  })

  it('allows admin overrules of service domains', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { bob } = sc.dids
    await agent.api.com.atproto.admin.updateAccountHandle(
      {
        did: bob,
        handle: 'bob-alt.test',
      },
      {
        headers: network.pds.adminAuthHeaders(),
        encoding: 'application/json',
      },
    )

    const dbHandle = await getHandleFromDb(network, bob)
    expect(dbHandle).toBe('bob-alt.test')
  })

  it('allows admin override of reserved domains', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { bob } = sc.dids
    await agent.api.com.atproto.admin.updateAccountHandle(
      {
        did: bob,
        handle: 'dril.test',
      },
      {
        headers: network.pds.adminAuthHeaders(),
        encoding: 'application/json',
      },
    )

    const dbHandle = await getHandleFromDb(network, bob)
    expect(dbHandle).toBe('dril.test')
  })

  it('requires admin auth', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { bob } = sc.dids
    const attempt = agent.api.com.atproto.admin.updateAccountHandle(
      {
        did: bob,
        handle: 'bob-alt.test',
      },
      {
        headers: sc.getHeaders(bob),
        encoding: 'application/json',
      },
    )
    await expect(attempt).rejects.toThrow('Authentication Required')
    const attempt2 = agent.api.com.atproto.admin.updateAccountHandle({
      did: bob,
      handle: 'bob-alt.test',
    })
    await expect(attempt2).rejects.toThrow('Authentication Required')
  })
})
