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

export const ozoneTest = test
  .extend(
    'dbTemplate',
    { scope: 'worker' },
    dbTemplateFixture('network', migrateNetwork),
  )
  .extend('dbUrl', { scope: 'file' }, dbFromTemplateFixture)
  .extend('dbCopies', { scope: 'file' }, dbCopiesFixture)
  .extend('networkOptions', { scope: 'file' }, {} as NetworkOptions)
  .extend('network', { scope: 'file' }, ({ dbUrl, networkOptions }, api) => {
    const options = {
      ...networkOptions,
      bsky: { ...networkOptions.bsky, authDisableAnonymous: true },
    }
    return networkFixture({ dbUrl, networkOptions: options }, api)
  })
  .extend('createNetwork', { scope: 'file' }, createNetworkFixture)

export function ozoneTestWithSeed(seed: Seed) {
  return ozoneTest.extend('sc', { scope: 'file' }, seededFixture(seed))
}

export const usersTest = ozoneTestWithSeed(usersSeed)
export const postsTest = ozoneTestWithSeed(postsSeed)
export const basicTest = ozoneTestWithSeed(basicSeed)
