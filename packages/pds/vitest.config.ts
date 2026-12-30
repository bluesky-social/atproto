import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, '**/dist/**', '**/_*.test.ts'],
    // As in CI, a missing snapshot fails: `pnpm test:updateSnapshot` writes it.
    update: 'none',
    server: {
      deps: {
        // @NOTE Workspace packages resolve to `packages/*/dist`, outside
        // `node_modules`, so vitest would otherwise transform and evaluate the
        // whole dev-env graph through its module runner. Load it natively.
        external: [
          /\/packages\/.+\/dist\//,
          // Outside `dist`, and imports a `dist` JSON file, which vitest would
          // externalize without its `type: 'json'` import attribute.
          /\/packages\/oauth\/oauth-client-browser-example\/server\.js$/,
        ],
      },
    },
    projects: [
      {
        extends: true,
        test: { name: 'unit', include: ['src/**/*.test.ts'] },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['tests/**/*.test.ts'],
          globalSetup: ['@atproto/dev-infra/vitest-global-setup'],
          testTimeout: 30_000,
          hookTimeout: 30_000,
          isolate: false,
        },
      },
    ],
  },
})
