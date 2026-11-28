import { sql } from 'kysely'
import { beforeAll, describe, expect, it } from 'vitest'
import { wait } from '@atproto/common'
import { TestNetwork } from '@atproto/dev-env'
import { Database } from '../src/db/index.js'
import { tools } from '../src/lexicons/index.js'

describe('moderation query cancellation', () => {
  let network: TestNetwork
  let db: Database

  beforeAll(async () => {
    await using stack = new AsyncDisposableStack()
    network = stack.use(
      await TestNetwork.create({
        dbPostgresSchema: 'ozone_query_cancellation',
        // @NOTE one connection is held by the label channel's LISTEN subscription.
        ozone: { dbPoolSize: 2 },
      }),
    )
    db = stack.use(
      new Database({
        ...network.ozone.ctx.db.opts,
        pool: undefined,
        poolSize: 2,
      }),
    )

    const cleanup = stack.move()
    return () => cleanup.disposeAsync()
  })

  async function queryIsActive(pattern: string) {
    const { rows } = await sql<{ active: boolean }>`
      SELECT EXISTS (
        SELECT 1 FROM pg_stat_activity
        WHERE pid <> pg_backend_pid() AND state = 'active'
          AND query LIKE ${pattern}
      ) AS active
    `.execute(db.db)
    return rows[0].active
  }

  async function until(check: () => Promise<boolean>) {
    const deadline = performance.now() + 2000
    while (!(await check())) {
      if (performance.now() >= deadline) throw new Error('Condition timed out')
      await wait(10)
    }
  }

  it.each([
    [tools.ozone.moderation.queryEvents.$lxm, 'moderation_event', 'limit=1'],
    [tools.ozone.team.listOnlineMembers.$lxm, 'report_activity', 'limit=1'],
    [
      tools.ozone.moderation.queryStatuses.$lxm,
      'moderation_subject_status',
      'limit=1',
    ],
    [
      tools.ozone.moderation.getReporterStats.$lxm,
      'report',
      'dids=did:example:reporter',
    ],
  ])(
    'cancels %s SQL on HTTP disconnect with a full API pool',
    async (nsid, table, params) => {
      const apiDb = network.ozone.ctx.db
      const locker = await db.pool.connect()
      const controller = new AbortController()
      // @NOTE pg_stat_activity truncates the long status projection before FROM.
      const pattern =
        table === 'moderation_subject_status'
          ? 'select "moderation_subject_status".*%'
          : table === 'report'
            ? '%WITH reports AS MATERIALIZED%'
            : `%from "${table}"%limit%`
      let request: Promise<unknown> | undefined
      try {
        await locker.query('BEGIN')
        await locker.query(`LOCK TABLE "${table}" IN ACCESS EXCLUSIVE MODE`)
        request = fetch(`${network.ozone.url}/xrpc/${nsid}?${params}`, {
          headers: await network.ozone.modHeaders(nsid),
          signal: controller.signal,
        }).catch((err) => err)
        await until(() => queryIsActive(pattern))
        expect(apiDb.pool.totalCount).toBe(2)
        expect(apiDb.pool.idleCount).toBe(0)
        controller.abort()
        expect(await request).toMatchObject({ name: 'AbortError' })
        // @NOTE the table remains locked: disappearance proves SQL was cancelled.
        await until(async () => !(await queryIsActive(pattern)))
        await until(async () => apiDb.pool.idleCount === 1)
      } finally {
        controller.abort()
        await request
        await locker.query('ROLLBACK')
        locker.release()
      }
      const response = await fetch(
        `${network.ozone.url}/xrpc/${nsid}?${params}`,
        {
          headers: await network.ozone.modHeaders(nsid),
        },
      )
      expect(response.status).toBe(200)
      await response.json()
    },
  )
})
