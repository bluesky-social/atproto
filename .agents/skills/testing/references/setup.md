# Vitest setup

A package's vitest config and the TypeScript config for its tests.

## Configuring the runner

Every tested package runs vitest. Where its config lives depends on the package's own files:

1. Package has a `vite.config.*` → **Vitest, configured inside that Vite config** (never a separate `vitest.config.ts`). See [Vite-based packages](#vite-based-packages).
2. Package has a `vitest.config.ts` → Vitest, configured there.
3. None of the above → the package has no test setup. Adopt vitest: create `vitest.config.ts` and `tsconfig.test.json` first, following [Adopting vitest in a new package](#adopting-vitest-in-a-new-package), then write the test.

## Adopting vitest in a new package

1. Add `vitest` to `devDependencies` and set `"test": "vitest run"` in `package.json`.
2. Create `vitest.config.ts` in the package root. Nearly every package in the repo has exactly this and nothing more:

   ```ts
   import { configDefaults, defineProject } from 'vitest/config'

   export default defineProject({
     test: {
       exclude: [...configDefaults.exclude, '**/dist/**', '**/_*.test.ts'],
     },
   })
   ```

   `defineProject` (not `defineConfig`) is what makes the package composable into the root workspace runner. Add `setupFiles`, `testTimeout`, `resolve.alias`, etc. only when the package actually needs them, as [packages/api](../../../../packages/api/vitest.config.ts), [packages/pds](../../../../packages/pds/vitest.config.ts) and [packages/ws-client](../../../../packages/ws-client/vitest.config.ts) do.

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

   Adjust the `../../` depth for nested packages (`packages/lex/*` and `packages/oauth/*` need `../../../`). For further `references`, see [TypeScript config for tests](#typescript-config-for-tests).

   Extend `include` for other test-only sources: benchmarks (`./src/**/*.bench.ts`, as [lex-json](../../../../packages/lex/lex-json/tsconfig.test.json) does) or ambient declarations (`./src/<example>.d.ts`).

5. Make sure the package's `tsconfig.json` references `./tsconfig.build.json`, `./tsconfig.test.json`, and — so the new `vitest.config.ts` gets type-checked — `./tsconfig.config.json`. If the package has no `tsconfig.config.json` yet, create one extending [tsconfig/config.tsconfig.json](../../../../tsconfig/config.tsconfig.json) with `include: ["./*.ts", "./*.js", "./*.cjs", "./*.mjs"]` (adjust the `../../` depth for nested packages). See [TypeScript config for tests](#typescript-config-for-tests).

## Vite-based packages

A package with a `vite.config.*` must use vitest, configured **inside that existing Vite config**. Vitest reads `vite.config.*` natively, so a separate `vitest.config.ts` would shadow the package's real build setup (plugins, `resolve.alias`, `optimizeDeps`, `conditions`) and the tests would run against a different module graph than the app.

Two additions to the Vite config, as in [oauth-provider-ui](../../../../packages/oauth/oauth-provider-ui/vite.config.js):

1. `/// <reference types="vitest/config" />` on the **first line** — this types the `test` key, which `defineConfig` from `vite` doesn't know about on its own.
2. A `test: {}` key in the exported config, kept empty unless an option is genuinely needed.

Everything else is unchanged: `vitest` in `devDependencies`, `"test": "vitest run"`, root `projects` registration, and a `tsconfig.test.json`.

Because the tests share the app's Vite config, they inherit its `resolve.alias` — import through the package's own aliases (`#/lib/foo.js`) exactly as production code does, rather than reaching for brittle relative paths.

## TypeScript config for tests

Tested packages split their TS config, each part referenced from the package's `tsconfig.json`:

```json
{
  "include": [],
  "references": [
    { "path": "./tsconfig.config.json" },
    { "path": "./tsconfig.build.json" },
    { "path": "./tsconfig.test.json" }
  ]
}
```

- `tsconfig.build.json` — `./src`, excludes `**/*.test.ts`, emits to `./dist`.
- `tsconfig.test.json` — test code, extending `tsconfig/vitest.tsconfig.json` (`noEmit`, `composite: false`). `include` is `["./tests", "./src/**/*.test.ts"]` in nearly every package.
- `tsconfig.config.json` — root-level config/script files (`vitest.config.ts`, …) that neither of the above covers, extending [tsconfig/config.tsconfig.json](../../../../tsconfig/config.tsconfig.json) with `include: ["./*.ts", "./*.js", "./*.cjs", "./*.mjs"]`. `exclude` any root file that imports `./src` or `./tests` (e.g. a `vitest.setup.ts`), or it drags the whole tree into this stricter program. Present whenever the package has such a file — which is nearly all of them.

The build is a TS project graph, so `references` is what makes imports resolve. `./tsconfig.build.json` alone covers anything the package already depends on at build time — which is most workspace imports. Add a further entry for each package the tests import but `src` doesn't, such as `@atproto/lex-server` for an in-process stub server, or `@atproto/dev-env` in the service packages whose integration tests boot it (`bsky`, `ozone`, `pds`).

Create `tsconfig.test.json` before writing the first test in a package that lacks one. Exact contents: [Adopting vitest in a new package](#adopting-vitest-in-a-new-package).
