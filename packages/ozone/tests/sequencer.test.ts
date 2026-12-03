import { describe, expect } from 'vitest'
import { readFromGenerator, wait } from '@atproto/common'
import { randomStr } from '@atproto/crypto'
import { EXAMPLE_LABELER } from '@atproto/dev-env'
import { networkTest } from '@atproto/dev-infra/fixtures'
import type { DidString } from '@atproto/lex'
import { currentDatetimeString } from '@atproto/lex'
import type { com } from '../src/lexicons/index.js'
import type { LabelsEvt } from '../src/sequencer/index.js'
import { Outbox } from '../src/sequencer/outbox.js'

const it = networkTest
  .extend('labels', { scope: 'file' }, ({ network }) => {
    const { sequencer } = network.ozone.ctx

    const loadFromDb = (lastSeen: number) => {
      return sequencer.db.db
        .selectFrom('label')
        .selectAll()
        .where('id', '>', lastSeen)
        .orderBy('id', 'asc')
        .execute()
    }

    const evtToDbRow = (e: LabelsEvt) => {
      const { ver: _, ...label } = e.labels[0]
      return {
        id: e.seq,
        ...label,
        neg: !!label.neg,
        cid: label.cid ? label.cid : '',
        exp: null,
        sig: label.sig ? Buffer.from(label.sig) : null,
        signingKeyId: network.ozone.ctx.signingKeyId,
      }
    }

    const createLabels = async (count: number) => {
      const labels: com.atproto.label.defs.Label[] = []
      for (let i = 0; i < count; i++) {
        const did: DidString = `did:example:${randomStr(10, 'base32')}`
        const label = {
          src: EXAMPLE_LABELER as DidString,
          uri: did,
          val: 'spam',
          neg: false,
          cts: currentDatetimeString(),
        }
        await network.ozone.ctx.db.transaction((dbTxn) =>
          network.ozone.ctx.modService(dbTxn).createLabels([label]),
        )
        labels.push(label)
      }
      return labels
    }

    return { loadFromDb, evtToDbRow, createLabels }
  })
  // What the tests read so far: each test reads on from where the last one
  // stopped.
  .extend(
    'seen',
    { scope: 'file' },
    () => ({ totalEvts: 0 }) as { totalEvts: number; lastSeen: number },
  )

describe('sequencer', () => {
  const caughtUp = (outbox: Outbox): (() => Promise<boolean>) => {
    return async () => {
      const lastEvt = await outbox.sequencer.curr()
      if (lastEvt === null) return true
      return outbox.lastSeen >= (lastEvt ?? 0)
    }
  }

  it('sends to outbox', async ({
    network,
    labels: { loadFromDb, evtToDbRow, createLabels },
    seen,
  }) => {
    const { sequencer } = network.ozone.ctx
    const count = 20
    seen.totalEvts += count
    await createLabels(count)
    const outbox = new Outbox(sequencer)
    const evts = await readFromGenerator(outbox.events(-1), caughtUp(outbox))
    expect(evts.length).toBe(seen.totalEvts)

    const fromDb = await loadFromDb(-1)
    expect(evts.map(evtToDbRow)).toEqual(fromDb)

    seen.lastSeen = evts.at(-1)?.seq ?? seen.lastSeen
  })

  it('sequences negative labels', async ({
    network,
    labels: { loadFromDb, evtToDbRow, createLabels },
    seen,
  }) => {
    const { sequencer } = network.ozone.ctx
    const count = 5
    seen.totalEvts += count
    const created = await createLabels(count)
    const toNegate = created
      .slice(0, 2)
      .map((l) => ({ ...l, neg: true, cts: currentDatetimeString() }))
    await network.ozone.ctx
      .modService(network.ozone.ctx.db)
      .createLabels(toNegate)

    const outbox = new Outbox(sequencer)
    const evts = await readFromGenerator(
      outbox.events(seen.lastSeen),
      caughtUp(outbox),
    )
    expect(evts.length).toBe(count)

    const fromDb = await loadFromDb(seen.lastSeen)
    expect(evts.map(evtToDbRow)).toEqual(fromDb)
    expect(evts[3].labels[0].uri).toEqual(toNegate[0].uri)
    expect(evts[3].labels[0].neg).toBe(true)
    expect(evts[4].labels[0].uri).toEqual(toNegate[1].uri)
    expect(evts[4].labels[0].neg).toBe(true)

    seen.lastSeen = evts.at(-1)?.seq ?? seen.lastSeen
  })

  it('handles cut over', async ({
    network,
    labels: { loadFromDb, evtToDbRow, createLabels },
    seen,
  }) => {
    const { sequencer } = network.ozone.ctx
    const count = 20
    seen.totalEvts += count
    const outbox = new Outbox(sequencer)
    const createPromise = createLabels(count)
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
    network,
    labels: { loadFromDb, evtToDbRow, createLabels },
    seen,
  }) => {
    const { sequencer } = network.ozone.ctx
    const count = 20
    seen.totalEvts += count
    const outbox = new Outbox(sequencer)
    const createPromise = createLabels(count)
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
    network,
    labels: { loadFromDb, evtToDbRow, createLabels },
    seen,
  }) => {
    const { sequencer } = network.ozone.ctx
    const count = 20
    seen.totalEvts += count
    const outbox = new Outbox(sequencer)
    const createPromise = createLabels(count)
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
    network,
    labels: { loadFromDb, createLabels },
    seen,
  }) => {
    const { sequencer } = network.ozone.ctx
    const count = 20
    seen.totalEvts += count
    const outbox = new Outbox(sequencer, { maxBufferSize: 5 })
    const gen = outbox.events(seen.lastSeen)
    const createPromise = createLabels(count)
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
    seen.lastSeen = fromDb.at(-1)?.id ?? seen.lastSeen
  })

  it('handles many open connections', async ({
    network,
    labels: { loadFromDb, evtToDbRow, createLabels },
    seen,
  }) => {
    const { sequencer } = network.ozone.ctx
    const count = 20
    const outboxes: Outbox[] = []
    for (let i = 0; i < 50; i++) {
      outboxes.push(new Outbox(sequencer))
    }
    const createPromise = createLabels(count)
    const readOutboxes = Promise.all(
      outboxes.map((o) =>
        readFromGenerator(o.events(seen.lastSeen), caughtUp(o), createPromise),
      ),
    )
    const [results] = await Promise.all([readOutboxes, createPromise])
    const fromDb = await loadFromDb(seen.lastSeen)
    for (const result of results) {
      expect(result.length).toBe(count)
      expect(result.map(evtToDbRow)).toEqual(fromDb)
    }
    seen.lastSeen = results[0].at(-1)?.seq ?? seen.lastSeen
  })
})
