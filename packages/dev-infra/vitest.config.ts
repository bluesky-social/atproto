import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['tests/*.test.ts'],
          globalSetup: ['./src/vitest-global-setup.ts'],
          testTimeout: 30_000,
        },
      },
    ],
  },
})
