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

export function networkTestWithSeed(seed: Seed) {
  return networkTest.extend('sc', { scope: 'file' }, seededFixture(seed))
}

export const noAppViewTest = test
  .extend('networkOptions', { scope: 'file' }, {} as NetworkOptions)
  .extend('network', { scope: 'file' }, noAppViewNetworkFixture)

export function noAppViewTestWithSeed(seed: Seed<TestNetworkNoAppView>) {
  return noAppViewTest.extend('sc', { scope: 'file' }, seededFixture(seed))
}
