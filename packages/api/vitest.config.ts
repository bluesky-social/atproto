import { configDefaults, defineProject } from 'vitest/config'

export default defineProject({
  test: {
    exclude: [
      ...configDefaults.exclude,
      // @NOTE dist may still hold test files compiled by older builds
      'dist/**',
      // Colocated test helpers
      '**/_*.test.ts',
    ],
    setupFiles: ['./vitest.setup.ts'],
  },
})
