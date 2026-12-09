---
name: testing
description: >
  Apply this monorepo's testing practices — vitest configuration, where test
  files belong, tsconfig wiring, and the dev-env fixture used by
  integration tests. Use before any code search when asked to add, write, or
  extend tests, add coverage, reproduce a bug with a failing test, configure
  the test runner, decide where a test belongs, run a single test file,
  or test a browser-based user flow. Covers unit, integration, and end-to-end
  tests, and routes UI work to the playwright skill.
disable-model-invocation: false
---

# Testing in this repo

Every tested package runs vitest (currently v5). Working knowledge of vitest itself is assumed — only the things this codebase does differently from the defaults are documented here.

Also read the reference that matches the test:

- **UI tests** — the test drives a UI (`packages/pds/tests/{oauth,account-manager}.test.ts`, or anything using the `puppeteer` `PageHelper`): [references/ui.md](references/ui.md), before asserting on any rendered string.
- **Stubs** — the test stubs a server or `fetch`, or waits on a server or socket: [references/stubs.md](references/stubs.md).
- **Integration tests** — service packages only (`pds`, `bsky`, `bsync`, `ozone`), on the vitest fixtures of their package's `tests/_fixtures.ts` (networks from `@atproto/dev-env/fixtures`, databases from `@atproto/dev-infra/fixtures`): [references/integration.md](references/integration.md).
- **Runner and tsconfig setup** — the package has no test setup yet (create `vitest.config.ts` and `tsconfig.test.json` before writing the first test), is Vite-based, or its vitest config or test tsconfig changes: [references/setup.md](references/setup.md).

If the test imports `@atproto/lex` or any `@atproto/lex-*` package, also read the [lex-schema skill](../lex-schema/SKILL.md) — schemas expose `$parse` / `$safeParse` / `$matches`, which make better assertions than hand-rolled shape checks.

## Where tests go

A test lives in the package whose behavior it checks, at the smallest scope that exercises it.

- **Unit tests** sit next to their subject: `foo.ts` + `foo.test.ts`, with collaborators stubbed (`vi.fn`, a fake `fetch`, an in-memory store). This is the default for new tests, in older packages too. Many unit-level tests (no running service, postgres or redis; an in-memory SQLite store is fine) still sit in older packages' `./tests`; move one next to its subject when you change it, rather than adding cases there. A service-package test that imports `@atproto/dev-env`, even for a fixture like `assetPath`, stays in `./tests`.
- **Broader tests**, exercising several modules together, go in the package's top-level `./tests` folder. They test the package's public API: they import the package by its own name (`@atproto/<pkg>`, which resolves through its `exports` to its build), not `../src`. Many existing `./tests` suites still import `../src`; that's fine, but move a suite toward the public API when you change it. They still stub whatever isn't under test; only the service packages' suites (`pds`, `bsky`, `ozone`, `bsync`) boot real services, postgres or redis.
- **Code vitest can't run from source**, because it needs the package's build step (e.g. TC39 decorators, which tsc lowers but vitest's transform doesn't), is tested from `./tests` against that build, like any public-API test, rather than by adding a transform to the vitest config. Build the package (`pnpm build`) before running those tests locally; CI's unit job runs against the build artifacts. [packages/oauth/jwk/tests](../../../packages/oauth/jwk/tests) does this for `Key` and `Keyset`.
- **A backend's behavior is tested in the backend.** `@atproto/dev-env` is only for the service packages (`pds`, `bsky`, `bsync`, `ozone`): a client library (`api`, `lex-client`, `lex-space`, …) checks how it builds requests and handles responses, against a stub, and PDS behavior goes in `pds` (driven through the library when it's what the library relies on). What an AppView answers belongs in `bsky`.
- **Shared helpers** go in `./tests/_util.ts` (or a `./tests/_util/` directory). The leading underscore keeps them out of glob-based test discovery. A helper for colocated `src` tests sits next to them as `_<name>.test.ts`: the `.test.ts` suffix keeps it out of `dist` and under the test tsconfig and lint rules, and the package's vitest config adds `'**/_*.test.ts'` to `exclude` (after `...configDefaults.exclude`) so it isn't collected as a test file. Never import from a collected test file: its `describe`/`it` calls register again in the importing file, so its tests run twice. Move what both files need into such a helper (eslint enforces it).
- **A suite shared by several implementations of one interface** lives in the interface package's `./tests` as a `_<name>.ts` helper that imports that package by its own name, never `../src`, so that it and the implementation's tests load the same build and `instanceof` holds. Each implementation's `./tests` imports it by relative path (`../../jwk/tests/_conformance.js` in `jwk-node` and `jwk-webcrypto`), the only relative import across package roots, and its `tsconfig.test.json` widens `rootDir` to `".."`.

### Tearing down

Close everything a test opens with these three rules, so that one failed close doesn't skip the rest and a setup that throws still closes what it registered:

1. **Helpers return disposables.** A helper or fixture that opens something returns an object implementing `[Symbol.asyncDispose]()`, which awaits the close and rejects on its error. It never registers its own cleanup (no `onTestFinished`, `afterAll` or `afterEach` inside it): the caller owns the lifetime.
2. **Shared resources are vitest fixtures**, never `let`s assigned in `beforeAll`/`beforeEach`: what a `beforeAll` would open is a `{ scope: 'file' }` fixture, what a `beforeEach` would open a test-scoped one, and tests destructure them from their first argument. A fixture closes what it opens in `onCleanup`, which doesn't run if its setup throws: one that opens something and then awaits more setup puts it on an `await using` `AsyncDisposableStack` and hands `stack.move()` to `onCleanup` at the end:

   ```ts
   const it = test.extend(
     'server',
     { scope: 'file' },
     async ({}, { onCleanup }) => {
       await using stack = new AsyncDisposableStack()
       const server = stack.use(http.createServer(handler))
       await once(server.listen(0, '127.0.0.1'), 'listening')
       const cleanup = stack.move()
       onCleanup(() => cleanup.disposeAsync())
       return server
     },
   )
   ```

   The conventions of [the integration reference](references/integration.md#the-dev-env-fixture) apply (one chain per file, `it.for` rather than `it.each`, the extended test's hooks). Vitest refuses a file-scoped fixture defined inside a `describe`: give each `describe`'s fixtures their own names in the file's chain. File fixtures are torn down at the end of the file, so setup that must be undone before the next `describe` runs (a patched global) stays a `describe`-scoped `beforeAll` that returns its stack's disposal. A package whose files share a non-trivial fixture exports it from `tests/_fixtures.ts`, or `_fixtures.test.ts` next to colocated `src` tests.

   `stack.use(x)` takes anything with `Symbol.asyncDispose` or `Symbol.dispose`: every dev-env fixture, `http.Server`, puppeteer's `Browser`, a `vi.spyOn` spy. Use `stack.adopt(x, close)` or `stack.defer(fn)` only for what has none (an http-terminator, a temp dir, a patched global to restore). The stack disposes in reverse order (the PDS before its PLC) and runs every disposer even after one rejects. If setup throws, `await using` disposes what was registered so far; once it succeeds, `move()` hands the resources over to the returned cleanup.

   The `jwk*` packages (`packages/oauth/jwk*`) are the exception: their tests also run on Node 22, which has neither `AsyncDisposableStack` nor `DisposableStack` (eslint enforces it). They use `using` and `await using`, which vitest lowers, instead of a stack.

3. **Per-test resources use `await using`**: `await using server = await startServer(…)`. Use `onTestFinished(fn)` (`context.onTestFinished` in an `it.concurrent` test) only for cleanup that isn't a disposable object, such as removing a temp dir. A disposable that must outlive an inner block is declared with `await using` at the test's top level (or goes on a per-test stack) instead.

Close a Node server with `server[Symbol.asyncDispose]()`, not a hand-rolled close promise, and register it for disposal as soon as it's created, before it listens: `await using server = createServer(…)` in a test, `stack.use(createServer(…))` in a helper, hook or fixture. Its extra teardown (`closeAllConnections()`, tracked sockets, an http-terminator) is a `stack.defer(…)` registered right after it, so that it runs first.

Don't spread one suite's teardown over `afterAll` hooks or a run of `await x.close()` calls: vitest runs a suite's `afterAll` hooks and `beforeAll` cleanups one after another and stops at the first that throws, leaking everything after it. Whatever a `beforeAll` sets up, a lone fixture or an overridden config value included, is undone by the cleanup that hook returns (a single undo may be returned directly: `return () => { cfg.x = previous }`). `afterAll` is only for undoing what the suite's tests themselves did, such as deleting the settings they wrote.

One trap:

- vitest runs `onTestFinished` cleanups after `afterEach` hooks and `beforeEach` cleanups: a `beforeEach` server whose close waits on something an `onTestFinished` cleanup releases (an open socket) deadlocks. Put both on one stack, in closing order.

## Imports

Import test utilities by name from `vitest`; nothing is ambient:

```ts
import { assert, describe, expect, it, vi } from 'vitest'
```

Prefer vitest's `assert` over `node:assert` — it narrows types and reports through vitest's error formatting.

## Labels

`it` and `test` are aliases at runtime, but this repo picks between them by what the label _is_:

- **`it('<description>', …)`** when the label is a sentence describing behavior. Reads as "it rejects invalid request bodies".
- **`test(case, …)`** when the label identifies a specific case: a function reference, a fixture name, a parameterized row. Reads as "test `parseCid`".

For `describe`, pass the function or class **reference** rather than a string when the suite covers a single named export — the label stays correct through renames:

```ts
describe(parseCid, () => { … })
describe(XrpcResponseError, () => { … })
```

Use a string label for conceptual groups that don't map to one export — an arrow function assigned to a const, a class method, a roundtrip pair (`describe('roundtrip toBase64 <-> fromBase64', …)`). Integration suites under `./tests` span many endpoints and are string-labeled by convention: `describe('pds profile views', …)`.

## Parameterized tests

Prefer `test.each` over a hand-rolled `for` loop. Each row is a case identifier, hence `test` and not `it`:

```ts
describe(isReconnectableClose, () => {
  test.each([
    { note: 'normal shutdown', code: CloseCode.Normal, expected: false },
    { note: 'internal error', code: CloseCode.InternalError, expected: true },
  ])('$note', ({ code, expected }) => {
    expect(isReconnectableClose(code)).toBe(expected)
  })
})
```

The label template is `'$note'` — `$`-prefixed, referring to a property of the row object. `'{note}'` does _not_ interpolate; it renders literally, so every case ends up with the same name.

To run one suite against several implementations of an interface, the implementation is the case identifier, so `describe.each` takes it — but the inner labels still describe behavior, so they stay `it`:

```ts
describe.each([utf8LenNode, utf8LenCompute])('%o', (utf8Len) => {
  // some implementations are runtime-optional; assert before the tests read them
  assert(utf8Len, 'utf8Len implementation should not be null')

  it('computes utf8 string length', () => {
    expect(utf8Len('a')).toBe(1)
  })
})
```

Fall back to `for (const c of cases) { test(c.name, …) }` only when the body shape genuinely can't be expressed as `test.each` — different nesting or a different number of assertions per case.

### Fixture files

Import JSON fixtures with the import attribute and hand the array straight to `test.each`, keyed on a label property:

```ts
import fixtures from './data-model-valid.json' with { type: 'json' }

test.each(fixtures)('$note', (fixture) => { … })
```

For the shared text fixtures in `interop-test-files/`, use the existing [`readInteropFile`](../../../packages/syntax/tests/_utils.ts) helper rather than re-implementing the read-and-filter logic:

```ts
test.each(readInteropFile('aturi_syntax_valid.txt'))('%s', (value) => { … })
```

## Assertions

### `assert` for narrowing

`assert()` narrows types; `expect(…).toBe(true)` does not. Preferring it means the rest of the test can read narrowed properties without a second guard or a cast:

```ts
assert(result.success)
expect(result.body).toEqual({ value: 'hello' }) // result.body is typed here
```

The same applies to instance checks before property assertions:

```ts
assert(err instanceof XrpcFetchError)
expect(err.cause).toBeInstanceOf(TypeError)
```

`expect(result).toMatchObject({ success: true })` is the worst of the three — no narrowing, and a weaker diagnostic on failure.

### Rejections

- `rejects.toThrow()` — the only assertion is that something threw.
- `rejects.toThrow(message)` — the only assertion beyond that is the message, as a string or regex.
- `rejects.toSatisfy(…)` — everything else, including checking exactly one non-message property (`err.cause`, `err instanceof X`, `err.code`).

Inside a `toSatisfy` callback, a failing `expect()` or `assert()` propagates as the test failure, so the assertions read normally and no try/catch is needed. The callback has to `return true` at the end — that line is only reached when everything passed:

```ts
await expect(someAsyncFn()).rejects.toSatisfy((err) => {
  assert(err instanceof SomeError)
  expect(err.cause).toBeInstanceOf(TypeError)
  return true
})
```

### Type-level assertions

Use `expectTypeOf` rather than a hand-rolled `const expectType = <T>(_: T) => {}` helper — it compiles to nothing, so it's free at runtime. This repo uses `toEqualTypeOf` for exact matches and `toMatchObjectType` for partial ones. Avoid `toMatchTypeOf`, which upstream deprecated in favor of those two.

```ts
expectTypeOf(result.body).toEqualTypeOf<{ blobRef: l.BlobRef }>()
expectTypeOf(response.body).toMatchObjectType<{ cursor?: string }>()
```

For deliberately invalid arguments, `// @ts-expect-error` with a reason:

```ts
// @ts-expect-error intentionally passing invalid params
params: { limit: 'not-a-number' },
```

### Custom matchers

Register them with `expect.extend` in a `setupFiles` entry, and type them in that same file with a `declare module 'vitest'` augmentation of `interface Matchers<R>`, each matcher returning `R`. Include the setup file in `tsconfig.test.json` and exclude it from `tsconfig.config.json`. See [packages/api/vitest.setup.ts](../../../packages/api/vitest.setup.ts).

## Mocks and spies

Always use `using` for spies, mocks and any object that implements `Disposable` or `AsyncDisposable`.

Type `vi.fn` with the function type when the test inspects how it was called:

```ts
const fetchHandler = vi.fn<FetchHandler>(async () =>
  Response.json({ value: 'ok' }),
)

await xrpc(fetchHandler, testQuery, { params: { limit: 25 } })

expect(fetchHandler).toHaveBeenCalledOnce()
const [path] = fetchHandler.mock.calls[0]
expect(path).toContain('/xrpc/io.example.testQuery')
```

When calls don't need inspecting, a plain typed function is clearer than a mock: `const fetchHandler: FetchHandler = async () => …`.

### Module mocks

Mocking a node built-in usually needs both the default and the named exports, since callers may use either form ([lexicon-resolver](../../../packages/lexicon-resolver/src/lexicon.test.ts) does this for DNS):

```ts
vi.mock('node:dns/promises', () => {
  const mock = { resolveTxt: vi.fn() }
  return { default: mock, ...mock }
})
```

To override only part of a module, spread the actual one:

```ts
vi.mock('./const.js', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('./const.js')
  return { ...actual, KWS_V2_COUNTRIES: new Set(['AA']) }
})
```

## Running tests

Run from inside the package directory:

```bash
pnpm test                        # full package suite
pnpm test path/to/file.test.ts   # single file
```

Don't put `--` before a file path. Running `vitest` directly works too, in service packages as well: their integration projects start postgres and redis themselves (see [references/integration.md](references/integration.md)).

A run doesn't write missing snapshots (`update: 'none'`, from the root and in the service packages), as in CI: a test that outlives its timeout would write its snapshots under a later test's name. Write them with `pnpm exec vitest run --update=new <file>`, or rewrite a run's snapshots with `pnpm test:updateSnapshot` in a service package. Spell the mode out: `-u <file>` takes the file as the mode and updates the whole suite.

From the repo root, every package registered in [vitest.config.ts](../../../vitest.config.ts) runs in a single vitest process, which a new tested package must join or CI never runs it. `pnpm test` runs them all, after each package's `pretest`, but doesn't build: build first (`pnpm run build`), and rebuild a service after changing it, as dev-env loads services from their `dist`. CI splits them into two disjoint sets by project name: `pnpm test:integration` (`--project '*integration*'`) runs the service packages' `integration` projects, sharded so that each shard spreads every package's files over the same workers, and `pnpm test:unit` (`--project '!*integration*'`) runs every other project, without infra.

## Logs

Every part of the code base uses pino logging, which is disabled by default. Enable it with `LOG_ENABLED=true` and redirect to a file with `LOG_DESTINATION=...`. For example, to run the full test suite and capture logs:

```bash
LOG_ENABLED=true LOG_DESTINATION=test.log pnpm test ...
```

Pretty print using:

```bash
cat test.log | pnpm exec pino-pretty
```
