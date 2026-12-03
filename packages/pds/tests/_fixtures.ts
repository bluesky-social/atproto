import { test } from 'vitest'
import type { TestNetworkNoAppView } from '@atproto/dev-env'
import {
  type NetworkOptions,
  type Seed,
  createNetworkFixture,
  migrateNetwork,
  networkFixture,
  noAppViewNetworkFixture,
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
 * For files whose network needs no appview: `networkOptions` (file), and
 * `network` (file), a `TestNetworkNoAppView` (a PDS and its PLC), which needs
 * no database.
 */
export const noAppViewTest = test
  .extend('networkOptions', { scope: 'file' }, {} as NetworkOptions)
  .extend('network', { scope: 'file' }, noAppViewNetworkFixture)

/**
 * {@link networkTest}, or {@link noAppViewTest}, plus `sc` (file): the seed
 * client of `network`, once `seed` ran and the network processed what it
 * wrote.
 *
 * @example
 * const it = seedTest(basicSeed, noAppViewTest)
 */
export function seedTest(seed: Seed): ReturnType<typeof withSeed>
export function seedTest(
  seed: Seed<TestNetworkNoAppView>,
  base: typeof noAppViewTest,
): ReturnType<typeof withSeedNoAppView>
export function seedTest(
  seed: Seed | Seed<TestNetworkNoAppView>,
  base?: typeof noAppViewTest,
) {
  return base
    ? withSeedNoAppView(seed as Seed<TestNetworkNoAppView>)
    : withSeed(seed as Seed)
}

function withSeed(seed: Seed) {
  return networkTest.extend('sc', { scope: 'file' }, seededFixture(seed))
}

function withSeedNoAppView(seed: Seed<TestNetworkNoAppView>) {
  return noAppViewTest.extend('sc', { scope: 'file' }, seededFixture(seed))
}
