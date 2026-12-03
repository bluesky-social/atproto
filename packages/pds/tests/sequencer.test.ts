import { describe, expect } from 'vitest'
import {
  cborDecode,
  cborEncode,
  readFromGenerator,
  wait,
} from '@atproto/common'
import { randomStr } from '@atproto/crypto'
import { noAppViewTest, seedTest } from '@atproto/dev-infra/fixtures'
import { readCarWithRoot } from '@atproto/repo'
import type { DidString } from '@atproto/syntax'
import {
  type SeqEvt,
  type SyncEvt,
  formatSeqSyncEvt,
} from '../src/sequencer/index.js'
import { Outbox } from '../src/sequencer/outbox.js'
import userSeed from './seeds/users.js'

const it = seedTest(userSeed, noAppViewTest)
  .extend('sequencing', { scope: 'file' }, ({ network, sc }) => {
    const sequencer = network.pds.ctx.sequencer
    const { alice, bob } = sc.dids

    const randomPost = async (by: DidString) =>
      sc.post(by, randomStr(8, 'base32'))
    const createPosts = async (count: number): Promise<void> => {
      const promises: Promise<unknown>[] = []
      for (let i = 0; i < count; i++) {
        if (i % 2 === 0) {
          promises.push(randomPost(alice))
        } else {
          promises.push(randomPost(bob))
        }
        await Promise.all(promises)
      }
    }

    const loadFromDb = (lastSeen: number) => {
      return sequencer.db.db
        .selectFrom('repo_seq')
        .select([
          'seq',
          'did',
          'eventType',
          'event',
          'invalidated',
          'sequencedAt',
        ])
        .where('seq', '>', lastSeen)
        .orderBy('seq', 'asc')
        .execute()
    }

    return { sequencer, createPosts, loadFromDb }
  })
  // Handed from each test to the next: the events sequenced so far (18 in
  // userSeed), and the last one read
  .extend('seen', { scope: 'file' }, () => ({ totalEvts: 18, lastSeen: 0 }))

describe('sequencer', () => {
  it.beforeEach(({ network }) => network.processAll())

  const evtToDbRow = (e: SeqEvt) => {
    const did = e.type === 'commit' ? e.evt.repo : e.evt.did
    const eventType = e.type === 'commit' ? 'append' : e.type
    return {
      seq: e.seq,
      did,
      eventType,
      event: Buffer.from(cborEncode(e.evt)),
      invalidated: 0,
      sequencedAt: e.time,
    }
  }

  const caughtUp = (outbox: Outbox): (() => Promise<boolean>) => {
    return async () => {
      const lastEvt = await outbox.sequencer.curr()
      if (lastEvt === null) return true
      return outbox.lastSeen >= (lastEvt ?? 0)
    }
  }

  it('sends to outbox', async ({
    sequencing: { sequencer, createPosts, loadFromDb },
    seen,
  }) => {
    const count = 20
    seen.totalEvts += count
    await createPosts(count)
    const outbox = new Outbox(sequencer)
    const evts = await readFromGenerator(outbox.events(-1), caughtUp(outbox))
    expect(evts.length).toBe(seen.totalEvts)

    const fromDb = await loadFromDb(-1)
    expect(evts.map(evtToDbRow)).toEqual(fromDb)

    seen.lastSeen = evts.at(-1)?.seq ?? seen.lastSeen
  })

  it('handles cut over', async ({
    sequencing: { sequencer, createPosts, loadFromDb },
    seen,
  }) => {
    const count = 20
    seen.totalEvts += count
    const outbox = new Outbox(sequencer)
    const createPromise = createPosts(count)
    const [evts] = await Promise.all([
      readFromGenerator(outbox.events(-1), caughtUp(outbox), createPromise),
      createPromise,
    ])
    expect(evts.length).toBe(seen.totalEvts)

    const fromDb = await loadFromDb(-1)
    expect(evts.map(evtToDbRow)).toEqual(fromDb)

    seen.lastSeen = evts.at(-1)?.seq ?? seen.lastSeen
  })

  it('only gets events after cursor', async ({
    sequencing: { sequencer, createPosts, loadFromDb },
    seen,
  }) => {
    const count = 20
    seen.totalEvts += count
    const outbox = new Outbox(sequencer)
    const createPromise = createPosts(count)
    const [evts] = await Promise.all([
      readFromGenerator(
        outbox.events(seen.lastSeen),
        caughtUp(outbox),
        createPromise,
      ),
      createPromise,
    ])

    // +1 because we send the lastSeen date as well
    expect(evts.length).toBe(count)

    const fromDb = await loadFromDb(seen.lastSeen)
    expect(evts.map(evtToDbRow)).toEqual(fromDb)

    seen.lastSeen = evts.at(-1)?.seq ?? seen.lastSeen
  })

  it('buffers events that are not being read', async ({
    sequencing: { sequencer, createPosts, loadFromDb },
    seen,
  }) => {
    const count = 20
    seen.totalEvts += count
    const outbox = new Outbox(sequencer)
    const createPromise = createPosts(count)
    const gen = outbox.events(seen.lastSeen)
    // read enough to start streaming then wait so that the rest go into the buffer,
    // then stream out from buffer
    const [firstPart] = await Promise.all([
      readFromGenerator(gen, caughtUp(outbox), createPromise, 5),
      createPromise,
    ])
    const secondPart = await readFromGenerator(
      gen,
      caughtUp(outbox),
      createPromise,
    )
    const evts = [...firstPart, ...secondPart]
    expect(evts.length).toBe(count)

    const fromDb = await loadFromDb(seen.lastSeen)
    expect(evts.map(evtToDbRow)).toEqual(fromDb)

    seen.lastSeen = evts.at(-1)?.seq ?? seen.lastSeen
  })

  it('errors when buffer is overloaded', async ({
    sequencing: { sequencer, createPosts, loadFromDb },
    seen,
  }) => {
    const count = 20
    seen.totalEvts += count
    const outbox = new Outbox(sequencer, { maxBufferSize: 5 })
    const gen = outbox.events(seen.lastSeen)
    const createPromise = createPosts(count)
    // read enough to start streaming then wait to stream rest until buffer is overloaded
    const overloadBuffer = async () => {
      await Promise.all([
        readFromGenerator(gen, caughtUp(outbox), createPromise, 5),
        createPromise,
      ])
      await wait(500)
      await readFromGenerator(gen, caughtUp(outbox), createPromise)
    }
    await expect(overloadBuffer).rejects.toThrow('Stream consumer too slow')

    await createPromise

    const fromDb = await loadFromDb(seen.lastSeen)
    seen.lastSeen = fromDb.at(-1)?.seq ?? seen.lastSeen
  })

  it('handles many open connections', async ({
    sequencing: { sequencer, createPosts, loadFromDb },
    seen,
  }) => {
    const count = 20
    const outboxes: Outbox[] = []
    for (let i = 0; i < 50; i++) {
      outboxes.push(new Outbox(sequencer))
    }
    const createPromise = createPosts(count)
    const readOutboxes = Promise.all(
      outboxes.map((o) =>
        readFromGenerator(o.events(seen.lastSeen), caughtUp(o), createPromise),
      ),
    )
    const [results] = await Promise.all([readOutboxes, createPromise])
    const fromDb = await loadFromDb(seen.lastSeen)
    for (let i = 0; i < 50; i++) {
      const evts = results[i]
      expect(evts.length).toBe(count)
      expect(evts.map(evtToDbRow)).toEqual(fromDb)
    }
    seen.lastSeen = results[0].at(-1)?.seq ?? seen.lastSeen
  })

  it('root block must be returned in sync event', async ({ network, sc }) => {
    const syncData = await network.pds.ctx.actorStore.read(
      sc.dids.alice,
      async (store) => {
        const root = await store.repo.storage.getRootDetailed()
        const { blocks } = await store.repo.storage.getBlocks([root.cid])
        return {
          cid: root.cid,
          rev: root.rev,
          blocks,
        }
      },
    )

    const dbEvt = await formatSeqSyncEvt(sc.dids.alice, syncData)
    const evt = cborDecode<SyncEvt>(dbEvt.event)
    expect(evt.did).toBe(sc.dids.alice)
    const car = await readCarWithRoot(evt.blocks)
    expect(car.root.toString()).toBe(syncData.cid.toString())
    // in the case of tooBig, the blocks must contain the root block only
    expect(car.blocks.size).toBe(1)
    expect(car.blocks.has(syncData.cid)).toBeTruthy()
  })
})
