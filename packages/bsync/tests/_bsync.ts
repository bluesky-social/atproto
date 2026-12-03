import getPort from 'get-port'
import { databaseTest } from '@atproto/dev-infra/database-fixtures'
import { BsyncService, authWithApiKey, createClient } from '../src/index.js'

/**
 * `bsync` (file): a bsync service, migrated in the file's own database, and
 * `client` (file): a client of it.
 */
export const bsyncTest = databaseTest
  .extend('bsync', { scope: 'file' }, async ({ dbUrl }, { onCleanup }) => {
    const bsync = await BsyncService.fromEnv({
      port: await getPort(),
      dbUrl,
      apiKeys: ['key-1'],
      longPollTimeoutMs: 500,
    })
    onCleanup(() => bsync.destroy())
    await bsync.ctx.db.migrateToLatestOrThrow()
    await bsync.start()
    return bsync
  })
  .extend('client', { scope: 'file' }, async ({ bsync }) => {
    return createClient({
      httpVersion: '1.1',
      baseUrl: `http://localhost:${bsync.ctx.cfg.service.port}`,
      interceptors: [authWithApiKey('key-1')],
    })
  })
