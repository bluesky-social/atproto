import { test } from 'vitest'
import {
  type TestNetwork,
  basicSeed,
  postsSeed,
  usersSeed,
} from '@atproto/dev-env'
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

export const networkTest = test
  .extend(
    'dbTemplate',
    { scope: 'worker' },
    dbTemplateFixture('network', migrateNetwork),
  )
  .extend('dbUrl', { scope: 'file' }, dbFromTemplateFixture)
  .extend('dbCopies', { scope: 'file' }, dbCopiesFixture)
  .extend('networkOptions', { scope: 'file' }, {} as NetworkOptions)
  .extend(
    'network',
    { scope: 'file' },
    async ({ dbUrl, networkOptions }, { onCleanup }) =>
      withoutHydrationDeadlines(
        await networkFixture({ dbUrl, networkOptions }, { onCleanup }),
      ),
  )
  .extend(
    'createNetwork',
    { scope: 'file' },
    async ({ dbCopies }, { onCleanup }) => {
      const createNetwork = await createNetworkFixture(
        { dbCopies },
        { onCleanup },
      )
      return async (options?: NetworkOptions) =>
        withoutHydrationDeadlines(await createNetwork(options))
    },
  )

export function networkTestWithSeed(seed: Seed) {
  return networkTest.extend('sc', { scope: 'file' }, seededFixture(seed))
}

export const usersTest = networkTestWithSeed(usersSeed)
export const postsTest = networkTestWithSeed(postsSeed)
export const basicTest = networkTestWithSeed(basicSeed)

// The dataplane calls that the hydrator gives 100ms (an `AbortSignal.timeout`),
// past which it serves its views without what they return.
const DEADLINED_CALLS = [
  'sampleFollowsFollowing',
  'getActivitySubscriptionsByActorAndSubjects',
  'getKnownLikers',
  'getFeatures',
] as const

type DataplaneCall = (
  request: unknown,
  options?: { signal?: AbortSignal },
) => Promise<unknown>

/**
 * Drops the deadline of the dataplane calls the hydrator fails open on (known
 * followers and likers, activity subscriptions, post view counts): tests that
 * assert what they return would fail whenever the machine is busy. Tests of
 * the fail-open path mock those calls themselves. Spies installed on these
 * calls still see the signal the hydrator passed.
 */
function withoutHydrationDeadlines(network: TestNetwork): TestNetwork {
  const calls = network.bsky.ctx.hydrator.dataplane as unknown as Record<
    (typeof DEADLINED_CALLS)[number],
    DataplaneCall
  >
  for (const name of DEADLINED_CALLS) {
    const call = calls[name].bind(calls)
    calls[name] = (request, options) =>
      call(request, { ...options, signal: undefined })
  }
  return network
}
