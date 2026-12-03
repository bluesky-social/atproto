import { describe, expect } from 'vitest'
import { ids } from '@atproto/api'
import { DAY } from '@atproto/common'
import { usersTest } from '@atproto/dev-infra/fixtures'

const it = usersTest
  .extend('mockHandles', { scope: 'file' }, async ({ network }) => {
    const mockHandles = {}
    const origResolve = network.bsky.dataplane.idResolver.handle.resolve
    network.bsky.dataplane.idResolver.handle.resolve = async (
      handle: string,
    ) => {
      if (mockHandles[handle] === null) {
        return undefined
      } else if (mockHandles[handle]) {
        return mockHandles[handle]
      }
      return origResolve(handle)
    }
    return mockHandles
  })
  .extend('backdateIndexedAt', { scope: 'file' }, async ({ network }) => {
    return async (did: string) => {
      const TWO_DAYS_AGO = new Date(Date.now() - 2 * DAY).toISOString()
      await network.bsky.db.db
        .updateTable('actor')
        .set({ indexedAt: TWO_DAYS_AGO })
        .where('did', '=', did)
        .execute()
    }
  })

describe('handle invalidation', () => {
  it('indexes an account with no proper handle', async ({
    network,
    sc,
    mockHandles,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    mockHandles['eve.test'] = null
    const eveAccnt = await sc.createAccount('eve', {
      handle: 'eve.test',
      email: 'eve@test.com',
      password: 'eve-pass',
    })
    await network.processAll()

    const res = await agent.api.app.bsky.actor.getProfile(
      { actor: eveAccnt.did },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyActorGetProfile,
        ),
      },
    )
    expect(res.data.handle).toEqual('handle.invalid')
  })

  it('invalidates out of date handles', async ({
    network,
    sc,
    mockHandles,
    backdateIndexedAt,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    await backdateIndexedAt(alice)

    const aliceHandle = sc.accounts[alice].handle
    // alice's handle no longer resolves
    mockHandles[aliceHandle] = null
    await sc.post(alice, 'blah')
    await network.processAll()
    const res = await agent.api.app.bsky.actor.getProfile(
      { actor: alice },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyActorGetProfile,
        ),
      },
    )
    expect(res.data.handle).toEqual('handle.invalid')
  })

  it('revalidates an out of date handle', async ({
    network,
    sc,
    mockHandles,
    backdateIndexedAt,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    await backdateIndexedAt(alice)
    const aliceHandle = sc.accounts[alice].handle
    // alice's handle no longer resolves
    delete mockHandles[aliceHandle]

    await sc.post(alice, 'blah')
    await network.processAll()
    const res = await agent.api.app.bsky.actor.getProfile(
      { actor: alice },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyActorGetProfile,
        ),
      },
    )
    expect(res.data.handle).toEqual(sc.accounts[alice].handle)
  })

  it('deals with handle contention', async ({
    network,
    sc,
    mockHandles,
    backdateIndexedAt,
  }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const { alice, bob } = sc.dids
    await backdateIndexedAt(bob)
    // make alice lose her handle so that the pds will let bob take her old handle
    mockHandles['not-alice.test'] = null
    await network.pds.ctx.accountManager.updateHandle(alice, 'not-alice.test')

    await pdsAgent.api.com.atproto.identity.updateHandle(
      {
        handle: sc.accounts[alice].handle,
      },
      { headers: sc.getHeaders(bob), encoding: 'application/json' },
    )
    await network.processAll()

    const aliceRes = await agent.api.app.bsky.actor.getProfile(
      { actor: alice },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyActorGetProfile,
        ),
      },
    )
    expect(aliceRes.data.handle).toEqual('handle.invalid')

    const bobRes = await agent.api.app.bsky.actor.getProfile(
      { actor: bob },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyActorGetProfile,
        ),
      },
    )
    expect(bobRes.data.handle).toEqual(sc.accounts[alice].handle)
  })
})
