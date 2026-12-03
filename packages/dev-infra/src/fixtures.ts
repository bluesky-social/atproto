import { test } from 'vitest'
import {
  type SeedClient,
  TestNetwork,
  TestNetworkNoAppView,
  type TestServerParams,
  basicSeed,
  postsSeed,
  usersSeed,
} from '@atproto/dev-env'
import {
  createDatabase,
  databasePrefix,
  databaseUrl,
  dropDatabase,
  query,
} from './database.ts'

/**
 * The `dbPostgresSchema` of every network: each network has a database of its
 * own, copied from a template migrated for this schema.
 */
const SCHEMA = 'test'

/** What a test file may pass to `TestNetwork.create()`. */
export type NetworkOptions = Omit<
  Partial<TestServerParams>,
  'dbPostgresUrl' | 'dbPostgresSchema'
>

export type Seed<Network extends TestNetworkNoAppView = TestNetwork> = (
  sc: SeedClient<Network>,
) => Promise<unknown>

// @NOTE Every test.extend() chain has worker fixtures of its own (a file's own
// chain too), and a project that isolates its files evaluates this module for
// each of them: the worker's template is shared through the global object.
const SHARED = Symbol.for('@atproto/dev-infra/fixtures')
type Shared = {
  template?: Promise<string>
  templateUsers: number
}
const shared: Shared = ((globalThis as { [SHARED]?: Shared })[SHARED] ??= {
  templateUsers: 0,
})

// @NOTE Vitest runs a file fixture that threw again for every test that uses
// it, on whatever the first attempt left behind: these keep the first attempt,
// so that each test reports its error rather than that of a retry.
const networks = new Map<string, Promise<TestNetwork>>()
const seeded = new WeakMap<TestNetworkNoAppView, Promise<SeedClient>>()

/**
 * Fixtures for a test file that needs postgres:
 *
 * - `dbTemplate` (worker): the name of a database where every service of a
 *   network is migrated, created once per worker. Never connect to it: a
 *   database with connections can't be copied.
 * - `dbUrl` (file): a database of the file's own, copied from `dbTemplate`.
 *
 * Both are dropped once their scope ends.
 */
export const dbTest = test
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  .extend('dbTemplate', { scope: 'worker' }, async ({}, { onCleanup }) => {
    const name = await (shared.template ??= createTemplate())
    shared.templateUsers++
    onCleanup(async () => {
      if (--shared.templateUsers > 0) return
      shared.template = undefined
      await dropDatabase(name)
    })
    return name
  })
  .extend('dbUrl', { scope: 'file' }, async ({ dbTemplate }, { onCleanup }) => {
    const name = await createDatabase(dbTemplate)
    onCleanup(() => dropDatabase(name))
    return databaseUrl(name)
  })

/**
 * {@link dbTest}, plus:
 *
 * - `networkOptions` (file): what `network` is created with, `{}` unless the
 *   file extends it (never override it: see the README).
 * - `network` (file): a `TestNetwork` on `dbUrl`, closed with the file.
 * - `createNetwork` (file): creates another network, on a database of its own,
 *   closed with the file. For files that need several networks, or one per
 *   `describe`.
 *
 * @example
 * const it = networkTest.extend('networkOptions', { scope: 'file' }, {
 *   bsky: { draftsLimit: 10 },
 * })
 */
export const networkTest = dbTest
  .extend('networkOptions', { scope: 'file' }, {} as NetworkOptions)
  .extend(
    'network',
    { scope: 'file' },
    async ({ dbUrl, networkOptions }, { onCleanup }) => {
      let creating = networks.get(dbUrl)
      if (!creating) {
        creating = TestNetwork.create({
          ...networkOptions,
          dbPostgresUrl: dbUrl,
          dbPostgresSchema: SCHEMA,
        })
        networks.set(dbUrl, creating)
      }
      const network = await creating
      onCleanup(async () => {
        networks.delete(dbUrl)
        await network.close()
      })
      return network
    },
  )
  .extend(
    'createNetwork',
    { scope: 'file' },
    async ({ dbTemplate }, { onCleanup }) => {
      const stack = new AsyncDisposableStack()
      onCleanup(() => stack.disposeAsync())
      return async (options: NetworkOptions = {}): Promise<TestNetwork> => {
        const name = await createDatabase(dbTemplate)
        stack.defer(() => dropDatabase(name))
        return stack.use(
          await TestNetwork.create({
            ...options,
            dbPostgresUrl: databaseUrl(name),
            dbPostgresSchema: SCHEMA,
          }),
        )
      }
    },
  )

/**
 * Fixtures for a test file whose network has no appview, hence no postgres:
 *
 * - `networkOptions` (file): what `network` is created with, `{}` unless the
 *   file extends it (never override it: see the README).
 * - `network` (file): a `TestNetworkNoAppView` (a PDS and its PLC), closed with
 *   the file.
 */
export const noAppViewTest = test
  .extend('networkOptions', { scope: 'file' }, {} as NetworkOptions)
  .extend(
    'network',
    { scope: 'file' },
    async ({ networkOptions }, { onCleanup }) => {
      const network = await TestNetworkNoAppView.create(networkOptions)
      onCleanup(() => network.close())
      return network
    },
  )

/**
 * {@link networkTest}, or the given `base`, plus `sc` (file): the seed client
 * of `network`, once `seed` ran and the network processed what it wrote.
 *
 * @example
 * const it = seedTest(knownFollowersSeed)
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
  return networkTest.extend('sc', { scope: 'file' }, async ({ network }) =>
    seedOnce(network, seed),
  )
}

function withSeedNoAppView(seed: Seed<TestNetworkNoAppView>) {
  return noAppViewTest.extend('sc', { scope: 'file' }, async ({ network }) =>
    seedOnce(network, seed),
  )
}

async function seedOnce<Network extends TestNetworkNoAppView>(
  network: Network,
  seed: Seed<Network>,
): Promise<SeedClient<Network>> {
  let seeding = seeded.get(network)
  if (!seeding) {
    seeding = (async () => {
      const sc = network.getSeedClient()
      await seed(sc)
      await network.processAll()
      return sc
    })()
    seeded.set(network, seeding)
  }
  return seeding as Promise<SeedClient<Network>>
}

export const usersTest = seedTest(usersSeed)
export const postsTest = seedTest(postsSeed)
export const basicTest = seedTest(basicSeed)

async function createTemplate(): Promise<string> {
  const name = `${databasePrefix}_template`
  await query(`CREATE DATABASE "${name}"`)
  try {
    await TestNetwork.migrate({
      dbPostgresUrl: databaseUrl(name),
      dbPostgresSchema: SCHEMA,
    })
  } catch (err) {
    await dropDatabase(name).catch(() => {})
    throw err
  }
  return name
}
