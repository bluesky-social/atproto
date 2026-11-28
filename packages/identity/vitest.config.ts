import { defineProject } from 'vitest/config'

export default defineProject({
  test: {
    // AsyncDisposableStack, which Node < 24 lacks (installs nothing otherwise)
    setupFiles: ['core-js/es/async-disposable-stack/index.js'],
  },
})
