import { sql } from 'kysely'
import { describe, expect } from 'vitest'
import type { Database } from '../src/index.js'
import { Method } from '../src/proto/bsync_pb.js'
import { bsyncTest as it } from './_fixtures.js'

describe('operations', () => {
  const validPayload0 = Buffer.from(JSON.stringify({ value: 0 }))
  const validPayload1 = Buffer.from(JSON.stringify({ value: 1 }))

  it.beforeEach(async ({ bsync }) => {
    await clearOps(bsync.ctx.db)
  })

  it('deletes', async ({ bsync, client }) => {
    const res1 = await client.putOperation({
      actorDid: 'did:example:a',
      namespace: 'app.bsky.some.col',
      key: 'key1',
      method: Method.CREATE,
      payload: validPayload0,
    })
    const res2 = await client.putOperation({
      actorDid: 'did:example:a',
      namespace: 'app.bsky.other.col#id',
      key: 'key1',
      method: Method.UPDATE,
      payload: validPayload1,
    })

    expect(res1.operation?.id).toBe('1')
    expect(res2.operation?.id).toBe('2')
    expect(await dumpOps(bsync.ctx.db)).toStrictEqual([
      {
        id: 1,
        actorDid: 'did:example:a',
        namespace: 'app.bsky.some.col',
        key: 'key1',
        method: Method.CREATE,
        payload: validPayload0,
        createdAt: expect.any(Date),
      },
      {
        id: 2,
        actorDid: 'did:example:a',
        namespace: 'app.bsky.other.col#id',
        key: 'key1',
        method: Method.UPDATE,
        payload: validPayload1,
        createdAt: expect.any(Date),
      },
    ])

    await client.deleteOperationsByActorAndNamespace({
      actorDid: 'did:example:a',
      namespace: 'app.bsky.some.col',
    })
    await client.deleteOperationsByActorAndNamespace({
      actorDid: 'did:example:a',
      namespace: 'app.bsky.other.col#id',
    })

    expect(await dumpOps(bsync.ctx.db)).toStrictEqual([])
  })
})

const dumpOps = async (db: Database) => {
  return db.db
    .selectFrom('operation')
    .selectAll()
    .orderBy('id', 'asc')
    .execute()
}

// @NOTE Restarts the id sequence too: the tests assert on ids, and the schema
// outlives the run.
const clearOps = async (db: Database) => {
  await sql`truncate table operation restart identity`.execute(db.db)
}
