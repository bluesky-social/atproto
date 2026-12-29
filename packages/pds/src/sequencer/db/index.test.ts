import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sql } from 'kysely'
import { describe, expect, test } from 'vitest'
import { type SequencerDb, getDb } from './index.js'

const walAutoCheckpoint = async (db: SequencerDb) => {
  const { rows } = await sql`pragma wal_autocheckpoint`.execute(db.db)
  return rows
}

// The path of a database file, in a temp dir of its own
const it = test.extend('file', async ({}, { onCleanup }) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pds-sequencer-db-'))
  onCleanup(() => rm(dir, { recursive: true, force: true }))
  return path.join(dir, 'sequencer.sqlite')
})

describe('getDb', () => {
  it('disables WAL auto-checkpointing when asked to', async ({ file }) => {
    await using db = getDb(file, true)
    expect(await walAutoCheckpoint(db)).toEqual([{ wal_autocheckpoint: 0 }])
  })

  it('keeps the SQLite default by default', async ({ file }) => {
    await using db = getDb(file)
    expect(await walAutoCheckpoint(db)).toEqual([{ wal_autocheckpoint: 1000 }])
  })
})
