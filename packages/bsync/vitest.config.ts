import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, '**/dist/**', '**/_*.test.ts'],
    server: {
      deps: {
        // @NOTE Workspace packages resolve to `packages/*/dist`, outside
        // `node_modules`, so vitest would otherwise transform and evaluate
        // them through its module runner. Load them natively.
        external: [/\/packages\/.+\/dist\//],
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
          // Starts postgres and redis when integration files run.
          globalSetup: ['@atproto/dev-infra/vitest-global-setup'],
          // Gives each worker a database of its own.
          setupFiles: ['@atproto/dev-infra/vitest-setup'],
          // @NOTE Import the module graph once per worker, not once per file.
          // Module state outlives the file: restore anything a test patches.
          isolate: false,
        },
      },
    ],
  },
})
