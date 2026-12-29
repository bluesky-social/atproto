import { TestNetworkNoAppView } from './network-no-appview.js'
import { TestNetwork } from './network.js'
import type { SeedClient } from './seed/client.js'
import type { TestServerParams } from './types.js'

/**
 * A vitest fixture function, as `test.extend(name, options, fixture)` takes it:
 * these let test suites compose networks into vitest fixtures, with the
 * databases of `@atproto/dev-infra/fixtures`. Vitest reads which fixtures one
 * depends on from the destructuring of its first parameter. (Declared here,
 * as vitest doesn't export it and dev-env doesn't depend on vitest.)
 */
export type Fixture<T, Context = object> = (
  context: Context,
  api: { onCleanup: (cleanup: () => void | Promise<void>) => void },
) => Promise<T>

/**
 * The `dbPostgresSchema` of the fixtures' networks: each network has a
 * database of its own, copied from a template that {@link migrateNetwork} set
 * up for this schema.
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

// @NOTE Vitest runs a file fixture that threw again for every test that uses
// it, on whatever the first attempt left behind: these keep the first attempt,
// so that each test reports its error rather than that of a retry.
const networks = new Map<string, Promise<TestNetwork>>()
const seeded = new WeakMap<TestNetworkNoAppView, Promise<SeedClient>>()

/**
 * Migrates every service of a network in the database at `dbUrl`: the setup of
 * the template database that `network` and `createNetwork` copy.
 */
export async function migrateNetwork(dbUrl: string): Promise<void> {
  await TestNetwork.migrate({ dbPostgresUrl: dbUrl, dbPostgresSchema: SCHEMA })
}

/**
 * A `TestNetwork` on `dbUrl`, a copy of a template set up by
 * {@link migrateNetwork}, created with `networkOptions` and closed on cleanup.
 */
export const networkFixture: Fixture<
  TestNetwork,
  { dbUrl: string; networkOptions: NetworkOptions }
> = async ({ dbUrl, networkOptions }, { onCleanup }) => {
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
}

/**
 * Creates more networks, each on a database from `dbCopies`, and closes them
 * on cleanup: for files that need several networks.
 */
export const createNetworkFixture: Fixture<
  (options?: NetworkOptions) => Promise<TestNetwork>,
  { dbCopies: () => Promise<string> }
> = async ({ dbCopies }, { onCleanup }) => {
  const stack = new AsyncDisposableStack()
  onCleanup(() => stack.disposeAsync())
  return async (options: NetworkOptions = {}): Promise<TestNetwork> =>
    stack.use(
      await TestNetwork.create({
        ...options,
        dbPostgresUrl: await dbCopies(),
        dbPostgresSchema: SCHEMA,
      }),
    )
}

/**
 * A `TestNetworkNoAppView` (a PDS and its PLC, which need no database),
 * created with `networkOptions` and closed on cleanup.
 */
export const noAppViewNetworkFixture: Fixture<
  TestNetworkNoAppView,
  { networkOptions: NetworkOptions }
> = async ({ networkOptions }, { onCleanup }) => {
  const network = await TestNetworkNoAppView.create(networkOptions)
  onCleanup(() => network.close())
  return network
}

/**
 * The seed client of `network`, once `seed` ran and the network processed what
 * it wrote.
 */
export function seededFixture<Network extends TestNetworkNoAppView>(
  seed: Seed<Network>,
): Fixture<SeedClient<Network>, { network: Network }> {
  return async ({ network }) => {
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
}
