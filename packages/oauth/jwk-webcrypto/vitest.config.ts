import { configDefaults, defineProject } from 'vitest/config'

export default defineProject({
  // WebcryptoKey relies on jose's browser build, which generates CryptoKeys
  // (its Node.js build generates KeyObjects)
  ssr: {
    resolve: { conditions: ['browser'], externalConditions: ['browser'] },
  },
  test: {
    exclude: [...configDefaults.exclude, '**/dist/**', '**/_*.test.ts'],
  },
})
