import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Kysely } from 'kysely'
import { sql } from 'kysely'
import type { Migration } from 'kysely/migration'
import { describe, expect, test, vi } from 'vitest'
import { Database } from './db.js'
import { Migrator } from './migrator.js'

const createsTable = (name: string): Migration => ({
  async up(db: Kysely<unknown>) {
    await db.schema.createTable(name).addColumn('x', 'integer').execute()
  },
})

// Each migration creates a table named after itself, so its effects are visible.
const migrationsFor = (...names: string[]): Record<string, Migration> =>
  Object.fromEntries(names.map((name) => [name, createsTable(`t_${name}`)]))

const executedNames = async (db: Database<unknown>): Promise<string[]> => {
  const { rows } = await sql<{
    name: string
  }>`select name from kysely_migration order by name`.execute(db.db)
  return rows.map((row) => row.name)
}

const tableNames = async (db: Database<unknown>): Promise<string[]> => {
  const { rows } = await sql<{
    name: string
  }>`select name from sqlite_master where type = 'table' and name like 't\\_%' escape '\\' order by name`.execute(
    db.db,
  )
  return rows.map((row) => row.name)
}

const resultNames = (results: { migrationName: string }[]) =>
  results.map((result) => result.migrationName)

const it = test
  .extend('db', ({}, { onCleanup }) => {
    const db = Database.sqlite(':memory:')
    onCleanup(() => db.close())
    return db
  })
  // The path of a database file in WAL mode, in a temp dir of its own
  .extend('file', async ({}, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()
    const dir = await mkdtemp(path.join(tmpdir(), 'pds-migrator-'))
    stack.defer(() => rm(dir, { recursive: true, force: true }))
    const file = path.join(dir, 'test.sqlite')
    const db = Database.sqlite(file, { fileMustExist: false })
    await db.ensureWal()
    await db.close()
    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return file
  })

describe('Migrator', () => {
  it('runs all known migrations on a fresh database', async ({ db }) => {
    const results = await new Migrator(
      db.db,
      migrationsFor('001', '002'),
    ).migrateToLatestOrThrow()

    expect(resultNames(results)).toEqual(['001', '002'])
    expect(await tableNames(db)).toEqual(['t_001', 't_002'])
    expect(await executedNames(db)).toEqual(['001', '002'])
  })

  it('tolerates later migrations it does not know', async ({ db }) => {
    await new Migrator(
      db.db,
      migrationsFor('001', '002', '003'),
    ).migrateToLatestOrThrow()

    const results = await new Migrator(
      db.db,
      migrationsFor('001'),
    ).migrateToLatestOrThrow()

    expect(results).toEqual([])
    expect(await executedNames(db)).toEqual(['001', '002', '003'])
    expect(await tableNames(db)).toEqual(['t_001', 't_002', 't_003'])
  })

  it('can reuse a migrator for repeated runs without retaining tolerated migrations', async ({
    db,
  }) => {
    await new Migrator(
      db.db,
      migrationsFor('001', '002', '003'),
    ).migrateToLatestOrThrow()
    const older = new Migrator(db.db, migrationsFor('001', '002'))

    for (let run = 0; run < 3; run++) {
      expect(await older.migrateToLatestOrThrow()).toEqual([])
      await expect(older.migrateToOrThrow('002')).rejects.toThrow(
        /corrupted migrations/,
      )
      expect(await executedNames(db)).toEqual(['001', '002', '003'])
      expect(await tableNames(db)).toEqual(['t_001', 't_002', 't_003'])
    }
  })

  it('compares tolerated migration names in the same order as Kysely definitions', async ({
    db,
  }) => {
    await new Migrator(
      db.db,
      migrationsFor('001Z', '001a'),
    ).migrateToLatestOrThrow()
    // @NOTE avoid Kysely's locale-sensitive timestamp tie-breaker so this
    // exercises the ordering of migration definitions alone.
    await sql`update kysely_migration set timestamp = '2000-01-01T00:00:00.000Z' where name = '001Z'`.execute(
      db.db,
    )
    await sql`update kysely_migration set timestamp = '2000-01-02T00:00:00.000Z' where name = '001a'`.execute(
      db.db,
    )

    expect(
      await new Migrator(db.db, migrationsFor('001Z')).migrateToLatestOrThrow(),
    ).toEqual([])
    expect(await tableNames(db)).toEqual(['t_001Z', 't_001a'])
  })

  it('runs its own pending migrations alongside tolerated later ones', async ({
    db,
  }) => {
    // A newer version ran 001-003, an older version (knowing 001-002) then
    // booted, and a newer-again version adds 004.
    await new Migrator(
      db.db,
      migrationsFor('001', '002', '003'),
    ).migrateToLatestOrThrow()

    const older = await new Migrator(
      db.db,
      migrationsFor('001', '002'),
    ).migrateToLatestOrThrow()
    expect(older).toEqual([])

    const newer = await new Migrator(
      db.db,
      migrationsFor('001', '002', '003', '004'),
    ).migrateToLatestOrThrow()
    expect(resultNames(newer)).toEqual(['004'])
    expect(await executedNames(db)).toEqual(['001', '002', '003', '004'])
  })

  it('still rejects an unknown migration that sorts before its latest', async ({
    db,
  }) => {
    await new Migrator(
      db.db,
      migrationsFor('001', '002'),
    ).migrateToLatestOrThrow()

    await expect(
      new Migrator(db.db, migrationsFor('001', '003')).migrateToLatestOrThrow(),
    ).rejects.toThrow(/corrupted migrations/)
  })

  it('still rejects a known migration missing before tolerated ones', async ({
    db,
  }) => {
    await new Migrator(
      db.db,
      migrationsFor('001', '003'),
    ).migrateToLatestOrThrow()

    await expect(
      new Migrator(db.db, migrationsFor('001', '002')).migrateToLatestOrThrow(),
    ).rejects.toThrow(/corrupted migrations/)
  })

  it('reports failures from migrateToLatest as a result, like kysely', async ({
    db,
  }) => {
    // A migration table this code can't read
    await sql`create table kysely_migration (x integer)`.execute(db.db)

    const { error, results } = await new Migrator(
      db.db,
      migrationsFor('001'),
    ).migrateToLatest()
    expect(error).toBeDefined()
    expect(results).toBeUndefined()
  })

  it('forwards migrateToLatest options to kysely', async ({ db }) => {
    // Without a transaction, a failing migration leaves its earlier effects,
    // which shows the option reached kysely.
    const { error } = await new Migrator(db.db, {
      '001': {
        async up(db: Kysely<unknown>) {
          await createsTable('t_001').up(db)
          throw new Error('boom')
        },
      },
    }).migrateToLatest({ disableTransactions: true })

    expect(error).toEqual(new Error('boom'))
    expect(await tableNames(db)).toEqual(['t_001'])
  })

  it('never migrates down past later migrations it does not know', async ({
    db,
  }) => {
    // Migrating "to" an earlier name is a rollback in kysely. With unknown
    // later migrations present it must fail, not delete their rows.
    await new Migrator(
      db.db,
      migrationsFor('001', '002', '003'),
    ).migrateToLatestOrThrow()

    await expect(
      new Migrator(db.db, migrationsFor('001', '002')).migrateToOrThrow('002'),
    ).rejects.toThrow(/corrupted migrations/)
    expect(await executedNames(db)).toEqual(['001', '002', '003'])
  })
})

describe('Migrator on a shared database file', () => {
  it('resets the lock flag after back-to-back migration runs', async ({
    file,
  }) => {
    await using db = Database.sqlite(file)
    const migrations: Record<string, Migration> = {}

    for (const name of ['001', '002', '003']) {
      migrations[name] = {
        async up(db: Kysely<unknown>) {
          const { rows } = await sql<{
            is_locked: number
          }>`select is_locked from kysely_migration_lock`.execute(db)
          expect(rows).toEqual([{ is_locked: 1 }])
          await createsTable(`t_${name}`).up(db)
        },
      }
      const migrator = new Migrator(db.db, { ...migrations })
      for (const expected of [[name], []]) {
        expect(resultNames(await migrator.migrateToLatestOrThrow())).toEqual(
          expected,
        )
        const { rows } = await sql<{
          is_locked: number
        }>`select is_locked from kysely_migration_lock`.execute(db.db)
        expect(rows).toEqual([{ is_locked: 0 }])
      }
      expect(await executedNames(db)).toEqual(Object.keys(migrations))
    }
    expect(await tableNames(db)).toEqual(['t_001', 't_002', 't_003'])
  })

  it('serializes concurrent migrations from two connections', async ({
    file,
  }) => {
    const migrations: Record<string, Migration> = {
      '001': {
        async up(db: Kysely<unknown>) {
          await db.schema.createTable('t_a').addColumn('x', 'integer').execute()
          // Hold the migration open so the other connection overlaps it
          await sleep(200)
          await db.schema.createTable('t_b').addColumn('x', 'integer').execute()
        },
      },
      '002': createsTable('t_c'),
    }
    await using db1 = Database.sqlite(file)
    await using db2 = Database.sqlite(file)
    const [results1, results2] = await Promise.all([
      new Migrator(db1.db, migrations).migrateToLatestOrThrow(),
      new Migrator(db2.db, migrations).migrateToLatestOrThrow(),
    ])

    // Exactly one connection did the work; the other found nothing pending
    expect([resultNames(results1), resultNames(results2)].sort()).toEqual([
      [],
      ['001', '002'],
    ])
    expect(await tableNames(db1)).toEqual(['t_a', 't_b', 't_c'])
    expect(await executedNames(db1)).toEqual(['001', '002'])
  })

  it('retries once when a newer version migrates between its read and its lock', async ({
    file,
  }) => {
    await using older = Database.sqlite(file)
    await using newer = Database.sqlite(file)
    await new Migrator(
      older.db,
      migrationsFor('001', '002'),
    ).migrateToLatestOrThrow()

    // Right after the older migrator's unlocked read, a newer version
    // commits 003, before the older one takes the migration lock.
    const migrator = new Migrator(older.db, migrationsFor('001', '002'))
    const read = migrator['readExecutedNames'].bind(migrator)
    let interleaved = false
    using spy = vi
      .spyOn(migrator as any, 'readExecutedNames')
      .mockImplementation(async () => {
        const names = await read()
        if (!interleaved) {
          interleaved = true
          await new Migrator(
            newer.db,
            migrationsFor('001', '002', '003'),
          ).migrateToLatestOrThrow()
        }
        return names
      })

    const results = await migrator.migrateToLatestOrThrow()

    expect(results).toEqual([])
    expect(spy).toHaveBeenCalledTimes(2)
    expect(await executedNames(older)).toEqual(['001', '002', '003'])
  })

  it('does not retry an unknown migration that sorts before its latest', async ({
    file,
  }) => {
    const db = Database.sqlite(file)
    try {
      await new Migrator(
        db.db,
        migrationsFor('001', '002'),
      ).migrateToLatestOrThrow()

      const migrator = new Migrator(db.db, migrationsFor('001', '003'))
      using spy = vi.spyOn(migrator as any, 'readExecutedNames')

      await expect(migrator.migrateToLatestOrThrow()).rejects.toThrow(
        /corrupted migrations/,
      )
      // Re-reading found nothing new, so it gave up instead of retrying
      expect(spy).toHaveBeenCalledTimes(2)
    } finally {
      await db.close()
    }
  })

  it('rolls back every pending migration when one fails', async ({ file }) => {
    const db = Database.sqlite(file)
    try {
      await expect(
        new Migrator(db.db, {
          '001': createsTable('t_a'),
          '002': {
            async up(db: Kysely<unknown>) {
              await createsTable('t_c').up(db)
              throw new Error('boom')
            },
          },
        }).migrateToLatestOrThrow(),
      ).rejects.toThrow(/boom/)
      expect(await tableNames(db)).toEqual([])
      expect(await executedNames(db)).toEqual([])
      const { rows } = await sql<{
        is_locked: number
      }>`select is_locked from kysely_migration_lock`.execute(db.db)
      expect(rows).toEqual([{ is_locked: 0 }])

      const results = await new Migrator(db.db, {
        '001': createsTable('t_a'),
        '002': createsTable('t_c'),
      }).migrateToLatestOrThrow()
      expect(resultNames(results)).toEqual(['001', '002'])
    } finally {
      await db.close()
    }
  })
})
