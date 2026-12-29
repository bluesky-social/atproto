import { sql } from 'kysely'
import { describe, expect } from 'vitest'
import { wait } from '@atproto/common'
import { createNotifOpChannel } from '../src/db/schema/notif_op.js'
import type { Database } from '../src/index.js'
import type { NotifOperation } from '../src/proto/bsync_pb.js'
import { bsyncTest as it } from './_fixtures.js'

describe('notifications', () => {
  it.beforeEach(async ({ bsync }) => {
    await clearNotifs(bsync.ctx.db)
  })

  describe('scanNotifOperations', () => {
    it('pages over created notif ops.', async ({ bsync, client }) => {
      await bsync.ctx.db.db
        .insertInto('notif_op')
        .values(
          Array.from({ length: 100 }, (_, i) => ({
            actorDid: `did:example:${i}`,
            priority: i % 2 === 0,
          })),
        )
        .execute()

      let cursor: string | undefined
      const operations: NotifOperation[] = []
      do {
        const res = await client.scanNotifOperations({
          cursor,
          limit: 30,
        })
        operations.push(...res.operations)
        cursor = res.operations.length ? res.cursor : undefined
      } while (cursor)

      expect(operations.length).toEqual(100)
      const operationIds = operations.map((op) => parseInt(op.id, 10))
      const ascending = (a: number, b: number) => a - b
      expect(operationIds).toEqual([...operationIds].sort(ascending))
    })

    it('supports long-poll, finding an operation.', async ({
      bsync,
      client,
    }) => {
      const scanPromise = client.scanNotifOperations({})
      await wait(100) // would be complete by now if it wasn't long-polling for an item
      const { id } = await bsync.ctx.db.db
        .insertInto('notif_op')
        .values({ actorDid: 'did:example:a' })
        .returning('id')
        .executeTakeFirstOrThrow()
      const { ref } = bsync.ctx.db.db.dynamic
      await sql`notify ${ref(createNotifOpChannel)}`.execute(bsync.ctx.db.db)
      const res = await scanPromise
      expect(res.operations.length).toEqual(1)
      expect(res.operations[0]).toMatchObject({
        id: String(id),
        actorDid: 'did:example:a',
      })
      expect(res.cursor).toEqual(String(id))
    })

    it('supports long-poll, not finding an operation.', async ({ client }) => {
      const res = await client.scanNotifOperations({})
      expect(res.cursor).toEqual('')
      expect(res.operations).toEqual([])
    })
  })
})

const clearNotifs = async (db: Database) => {
  await db.db.deleteFrom('notif_item').execute()
  await db.db.deleteFrom('notif_op').execute()
}
