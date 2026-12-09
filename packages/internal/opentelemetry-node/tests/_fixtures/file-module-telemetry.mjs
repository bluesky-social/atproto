// A service telemetry module instrumenting one of the service's own files
// (see packages/pds/src/instrumentation.ts), loaded with `node --import`.
import { URL } from 'node:url'
import { InstrumentationBase } from '@opentelemetry/instrumentation'
import {
  createFileModuleDefinition,
  setup,
} from '@atproto-labs/opentelemetry-node'

class GreetInstrumentation extends InstrumentationBase {
  constructor() {
    super('test-greet-instrumentation', '0.0.0', {})
  }

  init() {
    return [
      createFileModuleDefinition(
        new URL('./file-module-target.mjs', import.meta.url),
        (moduleExports) => {
          this._wrap(
            moduleExports,
            'greet',
            (original) => () => `${original()}, instrumented`,
          )
          return moduleExports
        },
        (moduleExports) => {
          if (moduleExports) this._unwrap(moduleExports, 'greet')
        },
      ),
    ]
  }
}

await setup(() => ({
  name: 'test-service',
  version: '0.0.0',
  instrumentations: [new GreetInstrumentation()],
}))
