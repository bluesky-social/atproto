# Vitest patterns

Repo-specific conventions and setup. Assumes working knowledge of vitest itself (currently v5) — only the things this codebase does differently from the defaults are documented here.

## Adopting vitest in a new package

1. Add `vitest` to `devDependencies` and set `"test": "vitest run"` in `package.json`.
2. Create `vitest.config.ts` in the package root. Nearly every package in the repo has exactly this and nothing more:

   ```ts
   import { defineProject } from 'vitest/config'

   export default defineProject({
     test: {},
   })
   ```

   `defineProject` (not `defineConfig`) is what makes the package composable into the root workspace runner. Add `setupFiles`, `testTimeout`, `resolve.alias`, etc. only when the package actually needs them, as [packages/api](../../../../packages/api/vitest.config.ts), [packages/pds](../../../../packages/pds/vitest.config.ts) and [packages/ws-client](../../../../packages/ws-client/vitest.config.ts) do. A package whose tests use `AsyncDisposableStack` needs the core-js `setupFiles` entry ([Tearing down](../SKILL.md#tearing-down)).

   **Exception:** if the package already has a `vite.config.*`, don't create `vitest.config.ts` — see [Vite-based packages](#vite-based-packages).

3. Register the package in the root [vitest.config.ts](../../../../vitest.config.ts) under `test.projects` so `pnpm test:unit` and the VSCode Vitest extension pick it up. Several entries are globs (`packages/lex/*`, `packages/oauth/*`, `packages/internal/*`), so a package placed under one of those directories needs no edit.

   **If the tests need dev-infra** (the postgres + redis docker stack), register the package in the root [vitest.integration.config.ts](../../../../vitest.integration.config.ts) instead. `pnpm test:unit` doesn't start dev-infra, so those tests would fail there; `pnpm test:integration` runs them inside [with-test-redis-and-db.sh](../../../../packages/dev-infra/with-test-redis-and-db.sh), and the package's own `pnpm test` runs them inside its dev-infra wrapper (`with-test-db.sh` for `bsync`, which needs no redis).

4. Create `tsconfig.test.json` extending the shared vitest config:

   ```json
   {
     "extends": ["../../tsconfig/vitest.tsconfig.json"],
     "include": ["./tests", "./src/**/*.test.ts"],
     "compilerOptions": {
       "rootDir": "."
     },
     "references": [{ "path": "./tsconfig.build.json" }]
   }
   ```

   Adjust the `../../` depth for nested packages (`packages/lex/*` and `packages/oauth/*` need `../../../`). `./tsconfig.build.json` is normally the only reference needed — it already pulls in the package's build-time deps, so a test importing `@atproto/lex-data` from `lex-json` resolves without an extra entry. Add one only for a package the tests import but `src` doesn't, such as `@atproto/lex-server` for a stub server, or `@atproto/dev-env` in a service package's integration tests.

   Extend `include` for other test-only sources: benchmarks (`./src/**/*.bench.ts`, as [lex-json](../../../../packages/lex/lex-json/tsconfig.test.json) does) or ambient declarations (`./src/core-js.d.ts`, as [oauth-client](../../../../packages/oauth/oauth-client/tsconfig.test.json) does).

5. Make sure the package's `tsconfig.json` references `./tsconfig.build.json`, `./tsconfig.test.json`, and — so the new `vitest.config.ts` gets type-checked — `./tsconfig.config.json`. If the package has no `tsconfig.config.json` yet, create one extending [tsconfig/config.tsconfig.json](../../../../tsconfig/config.tsconfig.json) with `include: ["./*.ts", "./*.js", "./*.cjs", "./*.mjs"]` (adjust the `../../` depth for nested packages). See the SKILL's [TypeScript config](../SKILL.md#typescript-config-for-tests) section.

## Vite-based packages

A package with a `vite.config.*` must use vitest, configured **inside that existing Vite config**. Vitest reads `vite.config.*` natively, so a separate `vitest.config.ts` would shadow the package's real build setup (plugins, `resolve.alias`, `optimizeDeps`, `conditions`) and the tests would run against a different module graph than the app.

Two additions to the Vite config, as in [oauth-provider-ui](../../../../packages/oauth/oauth-provider-ui/vite.config.js):

1. `/// <reference types="vitest/config" />` on the **first line** — this types the `test` key, which `defineConfig` from `vite` doesn't know about on its own.
2. A `test: {}` key in the exported config, kept empty unless an option is genuinely needed.

Everything else is unchanged: `vitest` in `devDependencies`, `"test": "vitest run"`, root `projects` registration, and a `tsconfig.test.json`.

Because the tests share the app's Vite config, they inherit its `resolve.alias` — import through the package's own aliases (`#/lib/foo.js`) exactly as production code does, rather than reaching for brittle relative paths.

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

For the shared text fixtures in `interop-test-files/`, use the existing [`readInteropFile`](../../../../packages/syntax/tests/_utils.ts) helper rather than re-implementing the read-and-filter logic:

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

Register them with `expect.extend` in a `setupFiles` entry, and type them in that same file with a `declare module 'vitest'` augmentation of `interface Matchers<R>`, each matcher returning `R`. Include the setup file in `tsconfig.test.json` and exclude it from `tsconfig.config.json`. See [packages/api/vitest.setup.ts](../../../../packages/api/vitest.setup.ts).

## Mocks and spies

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

Mocking a node built-in usually needs both the default and the named exports, since callers may use either form ([lexicon-resolver](../../../../packages/lexicon-resolver/src/lexicon.test.ts) does this for DNS):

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

### Integration configs

A package whose tests boot `@atproto/dev-env` should externalize workspace `dist` (`server.deps.external: [/\/packages\/.+\/dist\//]`) and run its `./tests` files in a separate project with `isolate: false`, as [bsky](../../../../packages/bsky/vitest.config.ts) does. Workspace packages resolve outside `node_modules`, so vitest otherwise transforms the whole service graph and re-imports it in every file. In such a project, `vi.mock` can't replace a module the service under test imports and module state outlives the file: patch the shared instance imported from `../../dist/…` instead, and restore it from the `beforeAll` stack (`stack.use(vi.spyOn(…))`, `stack.defer(…)`; see [Tearing down](../SKILL.md#tearing-down)). That includes configuration read at import time (`LOG_*`, the OTEL meter provider): don't stub env vars and re-import, change the shared instance at runtime — raise the pino logger's `level` and spy on its stream's `write`, or spy on the `events` reporter's methods.

`pnpm test:integration` pools every such package into one vitest process, so their configs must not set `maxWorkers` or disable file parallelism (vitest refuses to pool projects that disagree on it). CI shards them by recorded per-file durations (`vitest.integration.durations.json`; a file without one counts as the median, and every file adds 1s of setup); when shard times drift apart, refresh it from a green run with `node scripts/update-test-durations.mjs <run-id>`. Their files also run concurrently with each other, against one postgres and one redis: keep every piece of state per file (unique `dbPostgresSchema`, ports from `get-port`). The run starts from the repo root: resolve fixture paths from the module (`fileURLToPath(new URL(…, import.meta.url))`, or dev-env's `assetPath()` for its images), never from the cwd.

## Running tests

See [Running tests in SKILL.md](../SKILL.md#running-tests) — in particular, don't put `--` before a file path.
