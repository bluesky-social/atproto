import { sql } from 'kysely'
import { describe, expect, test } from 'vitest'
import { TestNetworkNoAppView } from '@atproto/dev-env'
// Importing from `dist` to circumvent circular dependency typing issues
import type { Database } from '../dist/db/index.js'

const getSynchronous = async <T>(db: Database<T>) => {
  const res = await sql<{
    synchronous: number
  }>`PRAGMA synchronous`.execute(db.db)
  return res.rows[0]?.synchronous
}

// A network per synchronousFull value, each with an account, alice
const it = test.extend(
  'networkFor',
  { scope: 'file' },
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  async ({}, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()
    const create = async (synchronousFull: boolean) => {
      const network = stack.use(
        await TestNetworkNoAppView.create({
          pds: { synchronousFull },
        }),
      )
      const sc = network.getSeedClient()
      await sc.createAccount('alice', {
        email: 'alice@test.com',
        handle: 'alice.test',
        password: 'alice-pass',
      })
      return { network, did: sc.dids.alice }
    }
    const full = await create(true)
    const normal = await create(false)
    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return (synchronousFull: boolean) => (synchronousFull ? full : normal)
  },
)

// PRAGMA synchronous reports 1 for NORMAL (better-sqlite3's WAL default) and 2 for FULL
describe.each([
  { synchronousFull: true, expected: 2 },
  { synchronousFull: false, expected: 1 },
])(
  'sqlite synchronous (synchronousFull: $synchronousFull)',
  ({ synchronousFull, expected }) => {
    it('applies to a fresh actor store connection', async ({ networkFor }) => {
      const { network, did } = networkFor(synchronousFull)
      await using db = await network.pds.ctx.actorStore.openDb(did)
      expect(await getSynchronous(db)).toBe(expected)
    })

    it('applies to the account db', async ({ networkFor }) => {
      const { network } = networkFor(synchronousFull)
      expect(await getSynchronous(network.pds.ctx.accountManager.db)).toBe(
        expected,
      )
    })

    it('applies to the sequencer db', async ({ networkFor }) => {
      const { network } = networkFor(synchronousFull)
      expect(await getSynchronous(network.pds.ctx.sequencer.db)).toBe(expected)
    })
  },
)
