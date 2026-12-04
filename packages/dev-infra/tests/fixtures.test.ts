import pg from 'pg'
import { describe, expect, test } from 'vitest'
import {
  dbCopiesFixture,
  dbFromTemplateFixture,
  dbTemplateFixture,
  emptyDbFixture,
} from '../src/fixtures.ts'

const it = test
  .extend(
    'dbTemplate',
    { scope: 'worker' },
    dbTemplateFixture('fixtures_test', async (dbUrl) => {
      await query(dbUrl, 'CREATE TABLE item (id integer)')
    }),
  )
  .extend('dbUrl', { scope: 'file' }, dbFromTemplateFixture)
  .extend('dbCopies', { scope: 'file' }, dbCopiesFixture)
  .extend('emptyDb', { scope: 'file' }, emptyDbFixture)

describe('database fixtures', () => {
  it('copies the template', async ({ dbTemplate, dbUrl }) => {
    expect(new URL(dbUrl).pathname).not.toBe(`/${dbTemplate}`)
    await expect(tables(dbUrl)).resolves.toEqual(['item'])
  })

  it('makes more copies, each of its own', async ({ dbUrl, dbCopies }) => {
    const copy = await dbCopies()
    expect(copy).not.toBe(dbUrl)
    await query(copy, 'INSERT INTO item VALUES (1)')
    await expect(count(copy)).resolves.toBe(1)
    await expect(count(dbUrl)).resolves.toBe(0)
  })

  it('gives an empty database', async ({ emptyDb }) => {
    await expect(tables(emptyDb)).resolves.toEqual([])
  })
})

async function query<R extends pg.QueryResultRow>(
  url: string,
  sql: string,
): Promise<R[]> {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    const { rows } = await client.query<R>(sql)
    return rows
  } finally {
    await client.end()
  }
}

async function tables(url: string): Promise<string[]> {
  const rows = await query<{ tablename: string }>(
    url,
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
  )
  return rows.map((row) => row.tablename)
}

async function count(url: string): Promise<number> {
  const [{ n }] = await query<{ n: number }>(
    url,
    'SELECT count(*)::integer AS n FROM item',
  )
  return n
}
