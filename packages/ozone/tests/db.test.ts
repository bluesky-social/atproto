import { sql } from 'kysely'
import { describe, expect } from 'vitest'
import { wait } from '@atproto/common'
import { networkTest } from '@atproto/dev-infra/fixtures'
import type { DidString } from '@atproto/lex'
import type { Database } from '../src/index.js'

const it = networkTest

describe('db', () => {
  it('handles client errors without crashing.', async ({ network }) => {
    const db = network.ozone.ctx.db
    const tryKillConnection = db.transaction(async (dbTxn) => {
      const result = await sql`select pg_backend_pid() as pid;`.execute(
        dbTxn.db,
      )
      const pid = result.rows[0]?.['pid'] as number
      await sql`select pg_terminate_backend(${pid});`.execute(db.db)
      await sql`select 1;`.execute(dbTxn.db)
    })
    // This should throw, but no unhandled error
    await expect(tryKillConnection).rejects.toThrow()
  })

  it('handles pool errors without crashing.', async ({ network }) => {
    const db = network.ozone.ctx.db
    const conn1 = await db.pool.connect()
    const conn2 = await db.pool.connect()
    const result = await conn1.query('select pg_backend_pid() as pid;')
    const conn1pid: number = result.rows[0].pid
    conn1.release()
    await wait(100) // let release apply, conn is now idle on pool.
    await conn2.query(`select pg_terminate_backend(${conn1pid});`)
    conn2.release()
  })

  describe('transaction()', () => {
    it('commits changes', async ({ network }) => {
      const db = network.ozone.ctx.db
      const result = await db.transaction(async (dbTxn) => {
        return await dbTxn.db
          .insertInto('repo_push_event')
          .values({
            eventType: 'pds_takedown',
            subjectDid: 'did:plc:x',
          })
          .returning('subjectDid')
          .executeTakeFirst()
      })

      if (!result) {
        return expect(result).toBeTruthy()
      }

      expect(result.subjectDid).toEqual('did:plc:x')

      const row = await db.db
        .selectFrom('repo_push_event')
        .selectAll()
        .where('subjectDid', '=', 'did:plc:x')
        .executeTakeFirst()

      expect(row).toMatchObject({
        eventType: 'pds_takedown',
        subjectDid: 'did:plc:x',
      })
    })

    it('rolls-back changes on failure', async ({ network }) => {
      const db = network.ozone.ctx.db
      const promise = db.transaction(async (dbTxn) => {
        await dbTxn.db
          .insertInto('repo_push_event')
          .values({
            eventType: 'pds_takedown',
            subjectDid: 'did:plc:y',
          })
          .returning('subjectDid')
          .executeTakeFirst()

        throw new Error('Oops!')
      })

      await expect(promise).rejects.toThrow('Oops!')

      const row = await db.db
        .selectFrom('repo_push_event')
        .selectAll()
        .where('subjectDid', '=', 'did:plc:y')
        .executeTakeFirst()

      expect(row).toBeUndefined()
    })

    it('indicates isTransaction', async ({ network }) => {
      const db = network.ozone.ctx.db
      expect(db.isTransaction).toEqual(false)

      await db.transaction(async (dbTxn) => {
        expect(db.isTransaction).toEqual(false)
        expect(dbTxn.isTransaction).toEqual(true)
      })

      expect(db.isTransaction).toEqual(false)
    })

    it('asserts transaction', async ({ network }) => {
      const db = network.ozone.ctx.db
      expect(() => db.assertTransaction()).toThrow('Transaction required')

      await db.transaction(async (dbTxn) => {
        expect(() => dbTxn.assertTransaction()).not.toThrow()
      })
    })

    it('does not allow leaky transactions', async ({ network }) => {
      const db = network.ozone.ctx.db
      let leakedTx: Database | undefined

      const tx = db.transaction(async (dbTxn) => {
        leakedTx = dbTxn
        await dbTxn.db
          .insertInto('repo_push_event')
          .values({ eventType: 'pds_takedown', subjectDid: 'did:plc:a' })
          .execute()
        throw new Error('test tx failed')
      })
      await expect(tx).rejects.toThrow('test tx failed')

      const attempt = leakedTx?.db
        .insertInto('repo_push_event')
        .values({ eventType: 'pds_takedown', subjectDid: 'did:plc:b' })
        .execute()
      await expect(attempt).rejects.toThrow('tx already failed')

      const res = await db.db
        .selectFrom('repo_push_event')
        .selectAll()
        .where('subjectDid', 'in', ['did:plc:a', 'did:plc:b'])
        .execute()

      expect(res.length).toBe(0)
    })

    it('ensures all inflight queries are rolled back', async ({ network }) => {
      const db = network.ozone.ctx.db
      let promise: Promise<unknown> | undefined = undefined
      const names: DidString[] = []
      try {
        await db.transaction(async (dbTxn) => {
          const queries: Promise<unknown>[] = []
          for (let i = 0; i < 20; i++) {
            const name: DidString = `did:plc:user${i}`
            const query = dbTxn.db
              .insertInto('repo_push_event')
              .values({
                eventType: 'pds_takedown',
                subjectDid: name,
              })
              .execute()
            names.push(name)
            queries.push(query)
          }
          promise = Promise.allSettled(queries)
          throw new Error()
        })
      } catch (err) {
        expect(err).toBeDefined()
      }
      if (promise) {
        await promise
      }

      const res = await db.db
        .selectFrom('repo_push_event')
        .selectAll()
        .where('subjectDid', 'in', names)
        .execute()
      expect(res.length).toBe(0)
    })
  })
})
