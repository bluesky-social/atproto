import { describe, expect, vitest } from 'vitest'
import { type AtpAgent, ids } from '@atproto/api'
import { cborDecode, cborEncode } from '@atproto/common'
import type { SeedClient, TestNetwork } from '@atproto/dev-env'
import { basicTest } from '@atproto/dev-infra/fixtures'
import { sequencer } from '@atproto/pds'
import type { DidString } from '@atproto/syntax'
import type { DatabaseSchemaType } from '../../src/data-plane/server/db/database-schema.js'
import { forSnapshot } from '../_util.js'

type Database = TestNetwork['bsky']['db']

const it = basicTest

describe('sync', () => {
  it('indexes permit history being replayed.', async ({ network, sc }) => {
    const pdsAgent = network.pds.getAgent()
    const { db } = network.bsky

    // Generate some modifications and dupes
    const { alice, bob, carol, dan } = sc.dids
    await sc.follow(alice, bob)
    await sc.follow(carol, alice)
    await sc.follow(bob, alice)
    await sc.follow(dan, bob)
    await sc.like(dan, sc.posts[alice][1].ref) // Identical
    await sc.like(alice, sc.posts[carol][0].ref) // Identical
    await updateProfile(sc, pdsAgent, alice, { displayName: 'ali!' })
    await updateProfile(sc, pdsAgent, bob, { displayName: 'robert!' })

    await network.processAll()

    // Table comparator
    const getTableDump = async () => {
      const [actor, post, profile, like, follow, dupes] = await Promise.all([
        dumpTable(db, 'actor', ['did']),
        dumpTable(db, 'post', ['uri']),
        dumpTable(db, 'profile', ['uri']),
        dumpTable(db, 'like', ['creator', 'subject']),
        dumpTable(db, 'follow', ['creator', 'subjectDid']),
        dumpTable(db, 'duplicate_record', ['uri']),
      ])
      return { actor, post, profile, like, follow, dupes }
    }

    // Mark originals
    const originalTableDump = await getTableDump()

    // Reprocess repos via sync subscription, on top of existing indices
    await network.bsky.sub.restart()
    await network.processAll()

    // Permissive of indexedAt times changing
    expect(forSnapshot(await getTableDump())).toEqual(
      forSnapshot(originalTableDump),
    )
  })

  it('indexes actor when commit is unprocessable.', async ({ network, sc }) => {
    // mock sequencing to create an unprocessable commit event
    using _ = vitest
      .spyOn(network.pds.ctx.sequencer, 'sequenceCommit')
      .mockImplementation(async function (
        this: typeof network.pds.ctx.sequencer,
        did,
        commitData,
      ) {
        const seqEvt = await sequencer.formatSeqCommit(did, commitData)
        const evt = cborDecode(seqEvt.event) as sequencer.CommitEvt
        evt.blocks = new Uint8Array() // bad blocks
        seqEvt.event = cborEncode(evt)
        await this.sequenceEvts([seqEvt])
      })

    // create account and index the initial commit event
    await sc.createAccount('jack', {
      handle: 'jack.test',
      email: 'jack@test.com',
      password: 'password',
    })
    await network.processAll()
    // confirm jack was indexed as an actor despite the bad event
    const actors = await dumpTable(network.bsky.db, 'actor', ['did'])
    expect(actors.map((a) => a.handle)).toContain('jack.test')
  })
})

async function updateProfile(
  sc: SeedClient,
  agent: AtpAgent,
  did: DidString,
  record: Record<string, unknown>,
) {
  return await agent.api.com.atproto.repo.putRecord(
    {
      repo: did,
      collection: ids.AppBskyActorProfile,
      rkey: 'self',
      record,
    },
    { headers: sc.getHeaders(did), encoding: 'application/json' },
  )
}

async function dumpTable<T extends keyof DatabaseSchemaType>(
  db: Database,
  tableName: T,
  pkeys: (keyof DatabaseSchemaType[T] & string)[],
) {
  const { ref, table } = db.db.dynamic
  let builder = db.db.selectFrom(table(tableName).as('t')).selectAll()
  pkeys.forEach((key) => {
    builder = builder.orderBy(ref(key))
  })
  return await builder.execute()
}
