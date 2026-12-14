import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import SqliteDB from 'better-sqlite3'
import * as ui8 from 'uint8arrays'
import { describe, expect, onTestFinished, test } from 'vitest'
import { wait } from '@atproto/common'
import { Secp256k1Keypair } from '@atproto/crypto'
import { ReservedPort, TestPds, TestPlc } from '@atproto/dev-env'
import type { DidString } from '@atproto/syntax'

// Tables added by the account DB's '009' and '010' migrations
const ACCOUNT_SPACES_TABLES = [
  'spaces_migration',
  'spaces_migration_stats',
  'spaces_migration_state',
  'space_notification_retry',
  'space_syncer_notification_retry',
  'space_notification_lease',
  'revoked_space_credential',
]

// Tables added by the actor store's '002' migration
const STORE_SPACES_TABLES = [
  'space',
  'memberspace_member',
  'space_policy',
  'space_record',
  'space_record_blob',
  'space_repo',
  'space_record_oplog',
  'space_writer',
  'space_notify_registration',
]

const waitFor = async (check: () => Promise<boolean>, timeoutMs = 30_000) => {
  const deadline = Date.now() + timeoutMs
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timed out')
    await wait(50)
  }
}

const withFile = <T>(file: string, fn: (db: SqliteDB.Database) => T): T => {
  const db = new SqliteDB(file)
  try {
    return fn(db)
  } finally {
    db.close()
  }
}

const migrations = (file: string) =>
  withFile(file, (db) =>
    db
      .prepare('select name from kysely_migration order by name')
      .all()
      .map((row) => (row as { name: string }).name),
  )

const it = test.extend('plc', { scope: 'file' }, async ({}, { onCleanup }) => {
  const plc = await TestPlc.create({})
  onCleanup(() => plc.close())
  return plc
})

/**
 * Upgrading a host from the release before spaces: a stock PDS boots on that
 * release's data directory and, through its real wiring, migrates the
 * databases, sweeps every store, and publishes every account's KEM key.
 */
describe('booting on a pre-spaces data directory', () => {
  it('migrates and publishes every existing account', async ({ plc }) => {
    const dirs = await Promise.all(
      [0, 1].map(() => mkdtemp(path.join(tmpdir(), 'pds-pre-spaces-'))),
    )
    onTestFinished(async () => {
      await Promise.all(
        dirs.map((dir) => rm(dir, { recursive: true, force: true })),
      )
    })
    const [dataDirectory, blobstoreDiskLocation] = dirs
    const rotationKey = await Secp256k1Keypair.create({ exportable: true })
    const env = {
      didPlcUrl: plc.url,
      dataDirectory,
      blobstoreDiskLocation,
      plcRotationKeyK256PrivateKeyHex: ui8.toString(
        await rotationKey.export(),
        'hex',
      ),
    }

    // Build the fixture: accounts made by this release, then everything the
    // spaces release added is reverted, as the release before it left them
    const dids: DidString[] = []
    let port: number
    let accountDbLoc: string
    let stores: { dbLocation: string; kemKeyLocation: string }[]
    {
      await using before = await TestPds.create({
        ...env,
        spacesMigration: 'disabled',
      })
      port = before.port
      for (let n = 0; n < 2; n++) {
        const agent = before.getAgent()
        await agent.createAccount({
          handle: `prespaces${n}.test`,
          email: `prespaces${n}@test.com`,
          password: 'hunter2',
        })
        dids.push(agent.assertDid as DidString)
      }
      accountDbLoc = before.ctx.cfg.db.accountDbLoc
      stores = await Promise.all(
        dids.map((did) => before.ctx.actorStore.getLocation(did)),
      )
      // The release before spaces never published a KEM key
      for (const did of dids) {
        await before.ctx.plcClient.updateData(did, rotationKey, (op) => {
          const { atproto_kem: _, ...verificationMethods } =
            op.verificationMethods
          return { ...op, verificationMethods }
        })
      }
    }
    // Kept for the second boot, as the DID docs name this host's URL: bound
    // again as soon as the first boot lets it go.
    await using socket = await ReservedPort.create(port)

    // Account DB: migrated through '008' only
    withFile(accountDbLoc, (db) => {
      for (const table of ACCOUNT_SPACES_TABLES) {
        db.exec(`drop table "${table}"`)
      }
      db.exec('drop index "actor_kem_key_state_unknown_idx"')
      db.exec('alter table "actor" drop column "kemKeyState"')
      db.prepare(
        "delete from kysely_migration where name in ('009', '010')",
      ).run()
    })
    expect(migrations(accountDbLoc).at(-1)).toBe('008')
    // Actor stores: migrated through '001' only, and no KEM key
    for (const { dbLocation, kemKeyLocation } of stores) {
      withFile(dbLocation, (db) => {
        for (const table of STORE_SPACES_TABLES)
          db.exec(`drop table "${table}"`)
        db.prepare("delete from kysely_migration where name = '002'").run()
      })
      expect(migrations(dbLocation)).toEqual(['001'])
      await rm(kemKeyLocation)
    }

    // Boot a stock PDS on it. The jitter window is closed so the publisher
    // starts right away.
    await using pds = await TestPds.create({
      ...env,
      socket,
      spacesMigrationSweepIntervalMs: 0,
      spacesMigrationJitterWindowMs: 0,
    })
    const { ctx } = pds
    expect(migrations(accountDbLoc)).toEqual(
      expect.arrayContaining(['009', '010']),
    )

    const { progress } = ctx.spacesMigration
    for (const [i, did] of dids.entries()) {
      // Swept and published: settled out of the table
      await waitFor(
        async () =>
          (await progress.recordedKemKeyState(did)) === 'published' &&
          (await progress.get(did)) === undefined,
      )
      expect(migrations(stores[i].dbLocation)).toEqual(['001', '002'])
      const held = (await ctx.actorStore.kemKeypair(did))?.did()
      expect(held).toEqual(expect.stringMatching(/^did:key:/))
      const { verificationMethods } = await ctx.plcClient.getDocumentData(did)
      expect(verificationMethods.atproto_kem).toBe(held)
    }

    expect(
      await ctx.accountManager.db.db
        .selectFrom('spaces_migration')
        .selectAll()
        .execute(),
    ).toEqual([])

    const res = await fetch(`${pds.url}/xrpc/_health`)
    expect(await res.json()).toMatchObject({
      spacesMigration: {
        total: 2,
        storesMigrated: 2,
        keysPublished: 2,
        unpublishable: 0,
        deactivated: 0,
        failing: 0,
        sweepFailing: 0,
      },
    })
  })
})
