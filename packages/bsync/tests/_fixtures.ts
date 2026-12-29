import type { AddressInfo } from 'node:net'
import { test } from 'vitest'
import { emptyDbFixture } from '@atproto/dev-infra/fixtures'
import { BsyncService, authWithApiKey, createClient } from '../src/index.js'

export const API_KEY = 'key-1'

export const bsyncTest = test
  .extend('dbUrl', { scope: 'file' }, emptyDbFixture)
  .extend('bsync', { scope: 'file' }, async ({ dbUrl }, { onCleanup }) => {
    // A fixture's cleanup doesn't run if its setup throws: the stack destroys
    // the service then.
    await using stack = new AsyncDisposableStack()
    const bsync = stack.adopt(
      await BsyncService.fromEnv({
        port: 0, // A port the OS picks
        dbUrl,
        apiKeys: [API_KEY],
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
      baseUrl: `http://localhost:${(bsync.server.address() as AddressInfo).port}`,
      interceptors: [authWithApiKey(API_KEY)],
    })
  })
