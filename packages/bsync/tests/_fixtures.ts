import getPort from 'get-port'
import { test } from 'vitest'
import { emptyDbFixture } from '@atproto/dev-infra/fixtures'
import { BsyncService, authWithApiKey, createClient } from '../src/index.js'

/**
 * The fixtures of the integration tests: `dbUrl` (file), an empty database of
 * the file's own, `bsync` (file), a bsync service migrated in it, and `client`
 * (file), a client of it.
 */
export const bsyncTest = test
  .extend('dbUrl', { scope: 'file' }, emptyDbFixture)
  .extend('bsync', { scope: 'file' }, async ({ dbUrl }, { onCleanup }) => {
    // A fixture's cleanup doesn't run if its setup throws: the stack destroys
    // the service then.
    await using stack = new AsyncDisposableStack()
    const bsync = stack.adopt(
      await BsyncService.fromEnv({
        port: await getPort(),
        dbUrl,
        apiKeys: ['key-1'],
        longPollTimeoutMs: 500,
      }),
      (b) => b.destroy(),
    )
    await bsync.ctx.db.migrateToLatestOrThrow()
    await bsync.start()
    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return bsync
  })
  .extend('client', { scope: 'file' }, async ({ bsync }) => {
    return createClient({
      httpVersion: '1.1',
      baseUrl: `http://localhost:${bsync.ctx.cfg.service.port}`,
      interceptors: [authWithApiKey('key-1')],
    })
  })
