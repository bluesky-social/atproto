import pg from 'pg'
import { DB_PREFIX_ENV } from './dev-infra.ts'

/**
 * Vitest setup file giving each test worker a postgres database of its own,
 * for projects that also list the global setup.
 *
 * Kysely's migrations hold a lock shared by the whole database, and introspect
 * every schema of the database first: in one database shared by every worker,
 * each test file's migrations wait for the other workers' and get slower as
 * schemas pile up. A worker runs one file at a time, so before each file runs,
 * the schemas its previous file left are dropped (but not `public`, which
 * holds extensions).
 */

const DROP_TEST_SCHEMAS = `DO $$
DECLARE s name;
BEGIN
  FOR s IN
    SELECT schema_name FROM information_schema.schemata
    WHERE schema_name NOT LIKE 'pg\\_%'
      AND schema_name NOT IN ('information_schema', 'public')
  LOOP
    EXECUTE format('DROP SCHEMA %I CASCADE', s);
  END LOOP;
END $$`

const prefix = process.env[DB_PREFIX_ENV]
const poolId = process.env.VITEST_POOL_ID

if (prefix && poolId && process.env.DB_POSTGRES_URL) {
  const url = new URL(process.env.DB_POSTGRES_URL)
  const database = `${prefix}_w${poolId}`
  if (
    url.pathname !== `/${database}` &&
    (await createDatabase(url, database))
  ) {
    url.pathname = `/${database}`
    process.env.DB_POSTGRES_URL = url.href
  }
  // Never in a database other workers use.
  if (url.pathname === `/${database}`) {
    await query(url, `SET lock_timeout = '10s'; ${DROP_TEST_SCHEMAS}`).catch(
      (err: unknown) => {
        // Only slower: test files use schemas of their own.
        console.warn(`[dev-infra] could not drop the previous schemas: ${err}`)
      },
    )
  }
}

/** Whether the worker can use the database, which may already exist. */
async function createDatabase(url: URL, database: string): Promise<boolean> {
  try {
    await query(url, `CREATE DATABASE "${database}"`)
    return true
  } catch (err) {
    const { code } = err as { code?: string }
    // duplicate_database: it outlives a worker that vitest replaces
    if (code === '42P04') return true
    // insufficient_privilege: share the database, as without this setup file
    if (code === '42501') {
      console.warn(`[dev-infra] cannot create a database per worker: ${err}`)
      return false
    }
    throw err
  }
}

async function query(url: URL, sql: string) {
  const client = new pg.Client({ connectionString: url.href })
  await client.connect()
  try {
    await client.query(sql)
  } finally {
    await client.end()
  }
}
