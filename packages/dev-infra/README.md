# dev-infra

Helpers for working with postgres and redis locally. Previously known as `pg`.

## Usage

`@atproto/dev-infra` provides an ephemeral postgres and redis: the `db_test` and `redis_test` services of [`docker-compose.yaml`](#docker-composeyaml), started unless they are already running, and removed on exit by the invocation that started them. Nested and concurrent invocations therefore share the containers of the one that started them.

Whatever runs with it gets `DB_POSTGRES_URL` and `REDIS_HOST`, plus the [`PG*` environment variables](https://www.postgresql.org/docs/current/libpq-envars.html) recognized by libpq (e.g. by `psql`). `DEV_INFRA=off` starts nothing and leaves the environment as it is.

It runs on Node 24+, from its TypeScript sources.

### Vitest global setup

A vitest project whose tests need postgres or redis lists the global setup in its config:

```ts
globalSetup: ['@atproto/dev-infra/vitest-global-setup'],
```

Vitest only runs the global setup when that project has test files to run. Every project of a run that lists it shares one dev-infra, which the last of them tears down.

Test files get a postgres database of their own from the [fixtures](#test-fixtures): Kysely's migration lock is database-wide, and its migrator introspects every schema of the database, so files sharing one database would wait for each other's migrations.

### Test fixtures

`@atproto/dev-infra/fixtures` exports postgres databases as [vitest fixture](https://vitest.dev/guide/test-context.html) functions, for projects that list the global setup. They load no other package: a test suite composes them with its own fixtures (the service packages compose them with `@atproto/dev-env/fixtures`'s networks, in their `tests/_fixtures.ts`).

| Function                       | Fixture                                                                         | Scope  |
| ------------------------------ | ------------------------------------------------------------------------------- | ------ |
| `dbTemplateFixture(key, init)` | a template database, created once per worker and `key`, set up by `init(dbUrl)` | worker |
| `dbFromTemplateFixture`        | a copy of `dbTemplate` (`CREATE DATABASE … TEMPLATE`), dropped with the file    | file   |
| `dbCopiesFixture`              | a function making more copies of `dbTemplate`, for files that need several      | file   |
| `emptyDbFixture`               | an empty database, for services that migrate what they need themselves          | file   |

```ts
const networkTest = test
  .extend(
    'dbTemplate',
    { scope: 'worker' },
    dbTemplateFixture('network', migrateNetwork),
  )
  .extend('dbUrl', { scope: 'file' }, dbFromTemplateFixture)
  .extend('network', { scope: 'file' }, networkFixture)
```

Each copy takes tens of milliseconds, where migrating every file's database took hundreds. `init` must close its connections, and nothing may connect to a template: a database with connections can't be copied. Every database's name starts with the owner's prefix, so the owner drops any that a cleanup missed.

- A fixture is created when a hook or test of the file first uses it (and counts against that hook's or test's timeout), and dropped when its scope ends. Tests and hooks get their fixtures by destructuring their first argument: vitest reads that destructuring from their source, up to the first `)`.
- Use the hooks of the extended test (`it.beforeEach`): vitest's own have no access to fixtures.
- To change a file's fixtures, extend them at its top level. Never `override()` a file fixture: the files of a worker share the imported test object (`isolate: false`), and a top-level override changes it for the worker's later files too.
- A fixture's `onCleanup` doesn't run if its setup throws: a fixture opening several things puts them on an `AsyncDisposableStack`, and moves it into `onCleanup` once set up.

### `with-dev-infra`

Runs a command with dev-infra, and exits with its exit code:

```
$ pnpm exec with-dev-infra psql -c 'select 1;'
```

### Keeping it up

`pnpm infra:up` (from the repo root) starts the `db_test` and `redis_test` containers, which test runs and `with-dev-infra` then reuse and leave running. `pnpm infra:down` removes them.

### Native postgres

With `DEV_INFRA=native`, or if `docker ps` fails, dev-infra uses the postgres at `DB_TEST_POSTGRES_URL` (required) and the redis at `REDIS_TEST_HOST` (optional), which it hands over as `DB_POSTGRES_URL` and `REDIS_HOST`; the `PG*` variables are not set. On exit, every schema in that database and the databases the test fixtures created are dropped (with `psql`) and redis is flushed (with `redis-cli`), so point these at throwaway instances. A postgres on the host avoids the latency of Docker's port forwarding (notably in a VM, as on macOS); for tests, run it with `fsync=off`, `synchronous_commit=off` and `full_page_writes=off`.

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
