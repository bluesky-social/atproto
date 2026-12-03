import { describe, expect, test } from 'vitest'
import { TestPds, TestPlc } from '@atproto/dev-env'
import { Client } from '@atproto/lex'
import type { DidString } from '@atproto/syntax'
import type { AppContext } from '../src/context.js'
import { internal } from '../src/lexicons/index.js'

const it = test
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  .extend('plcServer', { scope: 'file' }, async ({}, { onCleanup }) => {
    const plcServer = await TestPlc.create({})
    onCleanup(() => plcServer.close())
    return plcServer
  })
  .extend('pds', { scope: 'file' }, async ({ plcServer }, { onCleanup }) => {
    const pds = await TestPds.create({
      didPlcUrl: plcServer.url,
      spacesMigration: 'disabled',
    })
    onCleanup(() => pds.close())
    for (let n = 0; n < 3; n++) {
      await pds.getAgent().com.atproto.server.createAccount({
        email: `recount${n}@test.com`,
        handle: `recount${n}.test`,
        password: 'hunter2',
      })
    }
    return pds
  })
  .extend('stats', { scope: 'file' }, ({ pds }) => {
    const ctx = pds.ctx as unknown as AppContext
    const db = ctx.accountManager.db
    const client = new Client({ service: pds.url })

    // Drift as a write around the stats would leave it
    const drift = () =>
      db.db
        .updateTable('spaces_migration_stats')
        .set((eb) => ({ total: eb('total', '+', 5), failing: 2 }))
        .where('id', '=', 1)
        .execute()

    const recount = (fix?: boolean) =>
      client.call(
        internal.pds.recountSpacesMigration,
        { fix },
        { headers: pds.adminAuthHeaders() },
      )

    return { drift, recount }
  })

describe('spaces migration recount', () => {
  it('reports drift without writing on a dry run', async ({
    pds,
    stats: { drift, recount },
  }) => {
    const ctx = pds.ctx as unknown as AppContext
    await drift()
    const stored = await ctx.spacesMigration.progress.summary()

    const res = await recount()

    expect(res.fixed).toBe(false)
    expect(res.stored).toEqual(stored)
    expect(res.recounted).toEqual(await ctx.spacesMigration.progress.recount())
    expect(res.recounted.total).toBe(stored.total - 5)
    expect(await ctx.spacesMigration.progress.summary()).toEqual(stored)
  })

  it('overwrites the stats with the recount when asked', async ({
    pds,
    stats: { drift, recount },
  }) => {
    const ctx = pds.ctx as unknown as AppContext
    await drift()

    const res = await recount(true)

    expect(res.fixed).toBe(true)
    expect(res.stored).not.toEqual(res.recounted)
    expect(await ctx.spacesMigration.progress.summary()).toEqual(res.recounted)
  })

  it('loses no write that races it', async ({
    pds,
    stats: { drift, recount },
  }) => {
    const ctx = pds.ctx as unknown as AppContext
    await drift()
    const fresh = 'did:plc:recountrace0000000000000' as DidString

    // The bump inserts a row; whichever runs first, both land in the stats
    await Promise.all([recount(true), ctx.spacesMigration.progress.bump(fresh)])

    expect(await ctx.spacesMigration.progress.summary()).toEqual(
      await ctx.spacesMigration.progress.recount(),
    )
  })

  it('requires the admin token', async ({ pds }) => {
    const client = new Client({ service: pds.url })
    await expect(
      client.call(internal.pds.recountSpacesMigration, {}),
    ).rejects.toMatchObject({ error: 'AuthenticationRequired' })
    const { accessJwt } = (
      await pds.getAgent().com.atproto.server.createSession({
        identifier: 'recount0.test',
        password: 'hunter2',
      })
    ).data
    await expect(
      client.call(
        internal.pds.recountSpacesMigration,
        {},
        { headers: { authorization: `Bearer ${accessJwt}` } },
      ),
    ).rejects.toMatchObject({ error: 'AuthenticationRequired' })
  })
})
