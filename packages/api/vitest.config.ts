import { configDefaults, defineProject } from 'vitest/config'

export default defineProject({
  test: {
    exclude: [...configDefaults.exclude, '**/dist/**', '**/_*.test.ts'],
    setupFiles: ['./vitest.setup.ts'],
  },
})
