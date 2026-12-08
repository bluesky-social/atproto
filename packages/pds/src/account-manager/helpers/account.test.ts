import SqliteDB from 'better-sqlite3'
import { type CompiledQuery, Kysely, SqliteDialect } from 'kysely'
import { describe, expect, test } from 'vitest'
import { Database } from '../../db/index.js'
import {
  type AccountDb,
  type DatabaseSchema,
  getMigrator,
} from '../db/index.js'
import * as accountHelper from './account.js'

const it = test
  // Alice's and Bob's accounts, in a store logging the queries run against it
  .extend('store', { scope: 'file' }, async ({}, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()
    const sqlite = new SqliteDB(':memory:')
    const queries: CompiledQuery[] = []
    const db: AccountDb = stack.use(
      new Database(
        new Kysely<DatabaseSchema>({
          dialect: new SqliteDialect({ database: sqlite }),
          log: (event) => {
            if (event.level === 'query') queries.push(event.query)
          },
        }),
      ),
    )
    await getMigrator(db).migrateToLatestOrThrow()
    for (const name of ['alice', 'bob']) {
      const did = `did:example:${name}` as const
      await accountHelper.registerActor(db, {
        did,
        handle: `${name}.test` as const,
      })
      await accountHelper.registerAccount(db, {
        did,
        email: `${name}@test.com`,
        passwordScrypt: 'unused',
      })
    }
    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())

    const plan = (q: CompiledQuery): string[] =>
      sqlite
        .prepare(`EXPLAIN QUERY PLAN ${q.sql}`)
        .all(...(q.parameters as unknown[]))
        .map((row) => (row as { detail: string }).detail)

    const expectNoTableScan = (q: CompiledQuery) => {
      const scans = plan(q).filter((d) => /^SCAN (actor|account)\b/.test(d))
      expect({ sql: q.sql, scans }).toEqual({ sql: q.sql, scans: [] })
    }

    return { db, queries, expectNoTableScan }
  })
  // The queries run by the test alone
  .extend('queries', ({ store }) => {
    store.queries.length = 0
    return store.queries
  })

// Handles and emails are indexed only as lower("handle") and lower("email"), so
// a lookup that compares the bare column scans the whole table: fine with a few
// accounts, seconds of blocked event loop with a million.
describe('account lookups use the handle and email indexes', () => {
  it('getAccount by handle', async ({
    store: { db, expectNoTableScan },
    queries,
  }) => {
    const found = await accountHelper.getAccount(db, 'Alice.Test')
    expect(found?.did).toBe('did:example:alice')
    expect(queries).toHaveLength(1)
    queries.forEach(expectNoTableScan)
  })

  it('getAccountByEmail', async ({
    store: { db, expectNoTableScan },
    queries,
  }) => {
    const found = await accountHelper.getAccountByEmail(db, 'Bob@Test.com')
    expect(found?.did).toBe('did:example:bob')
    expect(queries).toHaveLength(1)
    queries.forEach(expectNoTableScan)
  })

  it("updateHandle's check that the handle is free", async ({
    store: { db, expectNoTableScan },
    queries,
  }) => {
    await expect(
      accountHelper.updateHandle(db, 'did:example:alice', 'bob.test'),
    ).rejects.toThrow(accountHelper.UserAlreadyExistsError)
    expect(queries).toHaveLength(1)
    queries.forEach(expectNoTableScan)
  })
})
