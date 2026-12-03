# Integration tests (service packages only)

Only services may rely on `@atproto/dev-env` for tests (we may even eventually move all integration tests there). Libraries should always keep their tests self-contained and not depend on the dev-env setup. They should mock or stub any external dependencies and manage their own test fixtures independently.

## The dev-env fixture

Integration tests in `pds`, `bsky` and `ozone` that need a real service constellation boot it through `@atproto/dev-env` rather than hand-wiring servers. Reach for it only when a stub can't do: a stub runs without infra and is faster. (`bsync`'s integration tests boot `bsync` directly against postgres, but dev-env is allowed in its `./tests` too.) It resolves from the repo root in every package, so eslint is what keeps it in the four service packages' `./tests` (`pds`, `bsky`, `bsync`, `ozone`), and out of their colocated `src/**/*.test.ts` files.

- `TestNetwork` — PDS + AppView + bsync + ozone + PLC. Needs postgres and redis. Get it from the [dev-infra fixtures](../../../../packages/dev-infra/README.md#test-fixtures) (`networkTest`, `usersTest`, `postsTest`, `basicTest`, `seedTest(seed)`, and `createNetwork` for more than one), which give each network a database of its own, copied from a template migrated once per worker. Never call `TestNetwork.create()` in a test file (eslint enforces it).
- `TestNetworkNoAppView` — PDS + PLC only, on a temp-dir store and a mock PLC database, with no postgres. Lighter; use it when the test doesn't touch the AppView. Get it from `noAppViewTest`, or `seedTest(seed, noAppViewTest)`; its `networkOptions` take `pds` and `plc` sub-options.
- `TestPds.create(config, overrides)` — a lone PDS; pair with `TestPlc.create({})` and set `didPlcUrl: plc.url`. The optional second argument is passed to `PDS.create` as `AppContext` overrides (e.g. `{ plcRotationKey }`); neither network class forwards it.
- `network.getSeedClient()` plus a seed exported from `@atproto/dev-env` (`basicSeed`, `usersSeed`, `quotesSeed`, …) populates accounts and records. Pick the smallest seed the test reads: `usersSeed` for accounts, `postsSeed` for posts to point at, `basicSeed` only for its follows, likes, replies, reposts or labels. Every seeded record costs each run a write and its indexing.
- `await network.processAll()` flushes the firehose so the AppView has caught up before you assert.

Every dev-env service (both networks, `TestPds`, `TestPlc`, `TestBsky`, `TestBsync`, `TestOzone`, `TestFeedGen`) implements `Symbol.asyncDispose`: one a file needs is a file fixture that closes it in `onCleanup`; one a single test needs, an `await using` in that test.

A file's state comes from fixtures, which vitest creates when a test or hook first uses them:

- One chain per file, at its top: `const it = postsTest.extend(…)…`. Pick the smallest base: `networkTest`, `usersTest`, `postsTest`, `basicTest`, or `seedTest(seed)` for any other seed, or for a stock seed plus the file's own setup. Options go in `.extend('networkOptions', { scope: 'file' }, {…})`; never `.override()` a fixture, which leaks into the worker's later files.
- Setup with side effects only (records, reports, roles, config flags of the file's own network) goes in the seed. Values tests read (refs, logged-in agents, extra services, helpers bound to the network) are file fixtures. Setup that tests rely on without reading it is a file fixture with `auto: true`, or goes in the seed.
- Tests destructure what they use from their first argument (`async ({ network, sc }) => …`) and derive cheap values in their body (`const agent = network.bsky.getAgent()`). Vitest reads that destructuring from the source up to the first `)`: no default values with calls, and no casts, in a parameter list. `it.each` handlers get no context: use `it.for(cases)('…', (item, { network }) => …)`.
- Use the extended test's hooks (`it.beforeEach`, …), as vitest's own can't see fixtures. A `describe`-scoped `it.beforeAll` may remain for setup that must not exist before that `describe` runs.

A test that resolves identities (handles, `did:plc`, `did:web`) against localhost must construct its resolver with `fetch: globalThis.fetch` — `@atproto/identity`'s default fetch is SSRF-protected and refuses localhost/private-IP targets silently.

Snapshot assertions go through each package's `forSnapshot()` helper in `tests/_util.ts`, which swaps DIDs, CIDs, and timestamps for stable placeholders so snapshots don't churn on every run. Refresh them with `pnpm test:updateSnapshot` (defined in `bsky`, `pds`, `ozone`, `bsync`).

## Database access

For Ozone integration tests, verify state through existing endpoints (for example, `queryEvents` for appeal events and `queryReports` for report state). Use direct database access only for fixtures that cannot be created through an API, or for tests specifically exercising database behavior.

Each test file gets a Postgres database of its own: a copy of a template migrated once per worker (`dbTest`, under `networkTest`), or an empty one (`databaseTest` from `@atproto/dev-infra/database-fixtures`, for services that migrate themselves, like bsync). Files never share a database: Kysely's migration lock is database-wide and its `Migrator` scans every schema, so files sharing one would queue behind each other's migrations.

## Vitest config

A package whose tests boot `@atproto/dev-env` should externalize workspace `dist` (`server.deps.external: [/\/packages\/.+\/dist\//]`) and run its `./tests` files in a separate project with `isolate: false`, as [bsky](../../../../packages/bsky/vitest.config.ts) does. Workspace packages resolve outside `node_modules`, so vitest otherwise transforms the whole service graph and re-imports it in every file. In such a project, `vi.mock` can't replace a module the service under test imports and module state outlives the file: patch the shared instance imported from `../../dist/…` instead, in a file fixture (`{ scope: 'file', auto: true }` when the whole file needs it) whose `onCleanup` restores it. That includes configuration read at import time (`LOG_*`, the OTEL meter provider): don't stub env vars and re-import, change the shared instance at runtime — raise the pino logger's `level` and spy on its stream's `write`, or spy on the `events` reporter's methods.

The root vitest config pools every package into one vitest process, so their configs must not set `maxWorkers` or disable file parallelism (vitest refuses to pool projects that disagree on it). CI shards them by recorded per-file durations (`vitest.durations.json`; a file without one counts as the median, and every file adds 1s of setup); when shard times drift apart, refresh it from a green run with `node scripts/update-test-durations.mjs <run-id>`. Their files also run concurrently with each other, against one postgres server and one redis: keep every piece of state per file (the fixtures' database, ports from `get-port`). The run starts from the repo root: resolve fixture paths from the module (`fileURLToPath(new URL(…, import.meta.url))`, or dev-env's `assetPath()` for its images), never from the cwd.

## Running tests

A project whose tests need postgres or redis lists [`@atproto/dev-infra/vitest-global-setup`](../../../../packages/dev-infra/README.md) in its `globalSetup` and `@atproto/dev-infra/vitest-setup` in its `setupFiles`, as the `integration` projects of the service packages do, and is named `integration`, which is how `pnpm test:unit` leaves it out. Vitest only runs a project's global setup when that project has files to run, so infra starts for any run that includes an integration file (`pnpm test`, a single file, the VSCode extension) and never for a unit-only one. The setup exports `DB_POSTGRES_URL` and `REDIS_HOST` to the test workers. `DEV_INFRA=off` skips it, as `pds`'s `pnpm test:sqlite` does for a faster loop without the docker infra; `DEV_INFRA=native` uses the postgres at `DB_TEST_POSTGRES_URL` instead of docker's, which on macOS avoids the VM's port-forwarding latency. The setup removes the containers it started when the run ends; to keep them across runs, start them with `pnpm infra:up` from the repo root (a run leaves running containers to whoever started them), and remove them with `pnpm infra:down`.

dev-env's test setup is slow: booting the services and seeding them takes a while. Until that setup is optimized, never run several packages' integration suites concurrently (separate `pnpm test` runs, or `pnpm --parallel`): the root `pnpm test` and `pnpm test:integration` pool them into a single vitest process for this reason. The same slowness is why the integration projects of `pds`, `bsky` and `ozone` set `testTimeout: 60000` and `hookTimeout: 60000`.
