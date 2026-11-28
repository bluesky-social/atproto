import { configDefaults, defineProject } from 'vitest/config'

export default defineProject({
  test: {
    // Colocated test helpers
    exclude: [...configDefaults.exclude, '**/_*.test.ts'],
    // AsyncDisposableStack, which Node < 24 lacks (installs nothing otherwise)
    setupFiles: ['core-js/es/async-disposable-stack/index.js'],
  },
})
