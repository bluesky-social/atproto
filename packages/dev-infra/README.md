# dev-infra

Helpers for working with postgres and redis locally. Previously known as `pg`.

## Usage

`@atproto/dev-infra` provides an ephemeral postgres and redis: the `db_test` and `redis_test` services of [`docker-compose.yaml`](#docker-composeyaml), started unless they are already running, and removed on exit by the invocation that started them. Nested and concurrent invocations therefore share the containers of the one that started them.

Whatever runs with it gets `DB_POSTGRES_URL` and `REDIS_HOST`, plus the [`PG*` environment variables](https://www.postgresql.org/docs/current/libpq-envars.html) recognized by libpq (e.g. by `psql`). `DEV_INFRA=off` starts nothing and leaves the environment as it is.

It runs on Node 24+, from its TypeScript sources.

### Vitest global setup

A vitest project whose tests need postgres or redis lists the global setup and the setup file in its config:

```ts
globalSetup: ['@atproto/dev-infra/vitest-global-setup'],
setupFiles: ['@atproto/dev-infra/vitest-setup'],
```

Vitest only runs the global setup when that project has test files to run. Every project of a run that lists it shares one dev-infra, which the last of them tears down.

The setup file points each test worker at a postgres database of its own (created on first use, dropped with the dev-infra), and drops the schemas the worker's previous test file left before the next one runs. Kysely's migration lock is database-wide, and its migrator introspects every schema of the database: in one shared database, every file's migrations would wait for the other workers' and slow down as schemas pile up. It is only needed by the files that don't use the [fixtures](#test-fixtures) yet, and goes away once every file does.

### Test fixtures

`@atproto/dev-infra/fixtures` exports [vitest fixtures](https://vitest.dev/guide/test-context.html) for the service packages' integration tests (in a project that lists the global setup). Each layer extends the one above it:

| Test                                  | Fixture                                                                     | Scope  |
| ------------------------------------- | --------------------------------------------------------------------------- | ------ |
| `dbTest`                              | `dbTemplate`: a database with every service of a `TestNetwork` migrated     | worker |
|                                       | `dbUrl`: the file's own copy of it (`CREATE DATABASE … TEMPLATE`)           | file   |
| `networkTest`                         | `networkOptions`: what `network` is created with, `{}` by default           | file   |
|                                       | `network`: a `TestNetwork` on `dbUrl`                                       | file   |
|                                       | `createNetwork(options?)`: another network, on another copy of the template | file   |
| `usersTest`, `postsTest`, `basicTest` | `sc`: the seed client of `network`, seeded and processed                    | file   |
| `seedTest(seed)`                      | the same, with a seed of the file's own                                     | file   |

Files whose network needs no appview (most of the PDS's) use `noAppViewTest` instead of `networkTest`: its `network` is a `TestNetworkNoAppView`, which needs no database, created with its `networkOptions`. `seedTest(seed, noAppViewTest)` adds the seeded `sc`.

Files whose services migrate what they need themselves (bsync's) use `databaseTest` from `@atproto/dev-infra/database-fixtures`: its `dbUrl` (file) is an empty database of the file's own. That module doesn't load dev-env.

A fixture is created when a hook or test of the file first uses it, and closed, or dropped, when its scope ends. A worker migrates the template once: a file's copy takes tens of milliseconds, where its own migrations took hundreds.

```ts
import { describe, expect } from 'vitest'
import { postsSeed } from '@atproto/dev-env'
import { seedTest } from '@atproto/dev-infra/fixtures'

const it = seedTest(async (sc) => {
  await postsSeed(sc)
  await sc.like(sc.dids.bob, sc.posts[sc.dids.alice][0].ref)
})

describe('actor likes', () => {
  it.beforeEach(({ network }) => network.processAll())

  it('returns posts liked by actor', async ({ network, sc }) => {
    // …
  })
})
```

- Set a file up in its seed, or in a fixture of its own, rather than in a `beforeAll` that fills variables: tests and hooks get their fixtures by destructuring their first argument, and vitest only sets up the fixtures they destructure.
- Use the hooks of the extended test (`it.beforeEach`): vitest's own have no access to fixtures.
- To change a file's fixtures, extend them at its top level: `usersTest.extend('networkOptions', { scope: 'file' }, { bsky: { draftsLimit: 10 } })`, or a file fixture of its own. Never `override()` a file fixture: the files of a worker share the imported test object (`isolate: false`), and a top-level override changes it for the worker's later files too.
- A fixture's setup counts against the timeout of the hook or test that first uses it.

### `with-dev-infra`

Runs a command with dev-infra, and exits with its exit code:

```
$ pnpm exec with-dev-infra psql -c 'select 1;'
```

### Keeping it up

`pnpm infra:up` (from the repo root) starts the `db_test` and `redis_test` containers, which test runs and `with-dev-infra` then reuse and leave running. `pnpm infra:down` removes them.

### Native postgres

With `DEV_INFRA=native`, or if `docker ps` fails, dev-infra uses the postgres at `DB_TEST_POSTGRES_URL` (required) and the redis at `REDIS_TEST_HOST` (optional), which it hands over as `DB_POSTGRES_URL` and `REDIS_HOST`; the `PG*` variables are not set. On exit, every schema in that database and the test workers' databases are dropped (with `psql`) and redis is flushed (with `redis-cli`), so point these at throwaway instances. A postgres on the host avoids the latency of Docker's port forwarding (notably in a VM, as on macOS); for tests, run it with `fsync=off`, `synchronous_commit=off` and `full_page_writes=off`.

### `docker-compose.yaml`

The Docker compose file can be used to run containerized versions of postgres either for single use (as dev-infra does), or for longer-term use. These are setup as separate services named `db_test` and `db` respectively. In both cases the database is available on the host machine's `localhost` and credentials are:

- Username: pg
- Password: password

However, each service uses a different port, documented below, to avoid conflicts.

#### `db_test` service for single use

The single-use `db_test` service does not have any persistent storage: its data directory is in memory (`tmpfs`), and it runs with `fsync`, `synchronous_commit` and `full_page_writes` off. When the container is removed, data in the database disappears with it.

This service runs on port `5433`.

```
$ docker compose up db_test   # start container
$ docker compose stop db_test # stop container
$ docker compose rm db_test   # remove container
```

#### `db` service for persistent use

The `db` service has persistent storage on the host machine managed by Docker under a volume named `pg_atp_db`. When the container is removed, data in the database will remain on the host machine. In order to start fresh, you would need to remove the volume.

This service runs on port `5432`.

```
$ docker compose up db -d    # start container
$ docker compose stop db     # stop container
$ docker compose rm db       # remove container
$ docker volume rm pg_atp_db # remove volume
```

#### `redis_test` service for single use

The single-use `redis_test` service does not have any persistent storage. When the container is removed, the data in redis disappears with it.

This service runs on port `6380`.

#### `redis` service for persistent use

The `redis` service has persistent storage on the host machine managed by Docker under a volume named `atp_redis`. When the container is removed, the data in redis will remain on the host machine. In order to start fresh, you would need to remove the volume.

This service runs on port `6379`.
