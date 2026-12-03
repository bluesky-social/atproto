# @atproto/dev-env: Local Developer Environment

A command-line application for developers to construct and manage development environments.

[![NPM](https://img.shields.io/npm/v/@atproto/dev-env)](https://www.npmjs.com/package/@atproto/dev-env)
[![Github CI Status](https://github.com/bluesky-social/atproto/actions/workflows/repo.yaml/badge.svg)](https://github.com/bluesky-social/atproto/actions/workflows/repo.yaml)

## Run the local stack

Use the Node version in the repository's `.nvmrc`. From the repository root,
install dependencies and build the generated schemas, services, and PDS UI:

```sh
pnpm install --frozen-lockfile
pnpm run build
make run-dev-env
```

Docker must be running. `make run-dev-env` starts disposable PostgreSQL and Redis
containers (with [`with-dev-infra`](../dev-infra/README.md#with-dev-infra)), or
reuses the existing test containers. Use a fresh database for a
fresh fixture set; the seed is intended to run once per environment. Stopping the
helper removes containers it created. Do not reset shared test containers while
another test or development environment is using them.

The stack includes PLC (2582), PDS (2583), AppView (2584), Ozone (2587), and bsync.
Service URLs and DIDs are available at `http://localhost:2581/`.

## REPL API

The following methods are available in the REPL.

### `status()`

List the currently active servers.

### `startPds(port?: number)`

Create a new PDS instance. Data is stored in memory.

### `stop(port: number)`

Stop the server at the given port.

### `mkuser(handle: string, pdsPort?: number)`

Create a new user.

### `user(handle: string): ServiceClient`

Get the `ServiceClient` for the given user.

## Test fixtures

`@atproto/dev-env/fixtures` exports networks and seeds as [vitest fixture](https://vitest.dev/guide/test-context.html) functions (without depending on vitest), for test suites to compose with the databases of `@atproto/dev-infra/fixtures`, as the service packages do in their `tests/_fixtures.ts`:

| Function                  | Fixture                                                                                    | Uses                      |
| ------------------------- | ------------------------------------------------------------------------------------------ | ------------------------- |
| `migrateNetwork(dbUrl)`   | not a fixture: sets a template database up for the networks, as `dbTemplateFixture`'s init | —                         |
| `networkFixture`          | a `TestNetwork` on a copy of that template, created with `networkOptions`                  | `dbUrl`, `networkOptions` |
| `createNetworkFixture`    | a function creating more networks, each on a copy of its own                               | `dbCopies`                |
| `noAppViewNetworkFixture` | a `TestNetworkNoAppView` (a PDS and its PLC), which needs no database                      | `networkOptions`          |
| `seededFixture(seed)`     | the seed client of `network`, once `seed` ran and the network processed what it wrote      | `network`                 |

Vitest runs a file fixture that threw again for every test that uses it: `networkFixture` and `seededFixture` keep their first attempt, so that every test reports its error.

## License

This project is dual-licensed under MIT and Apache 2.0 terms:

- MIT license ([LICENSE-MIT.txt](https://github.com/bluesky-social/atproto/blob/main/LICENSE-MIT.txt) or http://opensource.org/licenses/MIT)
- Apache License, Version 2.0, ([LICENSE-APACHE.txt](https://github.com/bluesky-social/atproto/blob/main/LICENSE-APACHE.txt) or http://www.apache.org/licenses/LICENSE-2.0)

Downstream projects and end users may chose either license individually, or both together, at their discretion. The motivation for this dual-licensing is the additional software patent assurance provided by Apache 2.0.
