import assert from 'node:assert'
import { threadId } from 'node:worker_threads'
import pg from 'pg'
import { DB_PREFIX_ENV } from './dev-infra.ts'

// Databases of the test fixtures, on the postgres at DB_POSTGRES_URL.

// The owner's prefix gets them dropped on exit, should a cleanup not run.
export const databasePrefix = `${process.env[DB_PREFIX_ENV] ?? 'devinfra'}_${process.pid}_${threadId}`

// @NOTE A project that isolates its files evaluates this module for each of
// them: the names' counter is shared through the global object.
const COUNTER = Symbol.for('@atproto/dev-infra/databases')
const counter = ((globalThis as { [COUNTER]?: { value: number } })[COUNTER] ??=
  { value: 0 })

/** Creates a database, empty or copied from `template`, and returns its name. */
export async function createDatabase(template?: string): Promise<string> {
  const name = `${databasePrefix}_${++counter.value}`
  await query(
    template
      ? `CREATE DATABASE "${name}" TEMPLATE "${template}"`
      : `CREATE DATABASE "${name}"`,
  )
  return name
}

export async function dropDatabase(name: string): Promise<void> {
  await query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
}

export function databaseUrl(name: string): string {
  const url = new URL(postgresUrl())
  url.pathname = `/${name}`
  return url.href
}

export async function query(sql: string): Promise<void> {
  const client = new pg.Client({ connectionString: postgresUrl() })
  await client.connect()
  try {
    await client.query(sql)
  } finally {
    await client.end()
  }
}

function postgresUrl(): string {
  const url = process.env.DB_POSTGRES_URL
  assert(
    url,
    'DB_POSTGRES_URL is not set: list @atproto/dev-infra/vitest-global-setup in the globalSetup of the vitest project',
  )
  return url
}
