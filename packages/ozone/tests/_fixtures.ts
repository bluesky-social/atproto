import { test } from 'vitest'
import { basicSeed, postsSeed, usersSeed } from '@atproto/dev-env'
import {
  type NetworkOptions,
  type Seed,
  createNetworkFixture,
  migrateNetwork,
  networkFixture,
  seededFixture,
} from '@atproto/dev-env/fixtures'
import {
  dbCopiesFixture,
  dbFromTemplateFixture,
  dbTemplateFixture,
} from '@atproto/dev-infra/fixtures'

export type { NetworkOptions, Seed }

/**
 * The fixtures of the integration tests: databases from
 * `@atproto/dev-infra/fixtures`, networks from `@atproto/dev-env/fixtures`.
 *
 * - `dbTemplate` (worker): a database with every service of a network
 *   migrated, created once per worker.
 * - `dbUrl` (file): the file's own copy of it; `dbCopies` (file) makes more.
 * - `networkOptions` (file): what `network` is created with, `{}` unless the
 *   file extends it (never override it: it would leak into the worker's later
 *   files).
 * - `network` (file): a `TestNetwork` on `dbUrl`.
 * - `createNetwork` (file): creates more networks, each on a copy of its own.
 */
export const networkTest = test
  .extend(
    'dbTemplate',
    { scope: 'worker' },
    dbTemplateFixture('network', migrateNetwork),
  )
  .extend('dbUrl', { scope: 'file' }, dbFromTemplateFixture)
  .extend('dbCopies', { scope: 'file' }, dbCopiesFixture)
  .extend('networkOptions', { scope: 'file' }, {} as NetworkOptions)
  .extend('network', { scope: 'file' }, networkFixture)
  .extend('createNetwork', { scope: 'file' }, createNetworkFixture)

/**
 * {@link networkTest}, plus `sc` (file): the seed client of `network`, once
 * `seed` ran and the network processed what it wrote.
 */
export function seedTest(seed: Seed) {
  return networkTest.extend('sc', { scope: 'file' }, seededFixture(seed))
}

export const usersTest = seedTest(usersSeed)
export const postsTest = seedTest(postsSeed)
export const basicTest = seedTest(basicSeed)
