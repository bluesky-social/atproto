import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['tests/*.test.ts'],
          // Starts postgres and redis, which the networks of ./tests/files
          // need.
          globalSetup: ['./src/vitest-global-setup.ts'],
          testTimeout: 60000,
        },
      },
    ],
  },
})
