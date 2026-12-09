// Imports the file the way services import their own modules: by relative
// path.
import { greet } from './file-module-target.mjs'

const greeting = greet()
if (greeting !== 'hello, instrumented') {
  throw new Error(`greet() was not instrumented: "${greeting}"`)
}
