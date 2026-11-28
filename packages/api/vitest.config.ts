import { defineProject } from 'vitest/config'

export default defineProject({
  test: {
    // @NOTE dist may still hold test files compiled by older builds
    exclude: ['dist/**', 'node_modules/**'],
    setupFiles: ['./vitest.setup.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
})
