import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DiagLogger } from '@opentelemetry/api'
import { safeExecuteInTheMiddle } from '@opentelemetry/instrumentation'
import pkg from '../../package.json' with { type: 'json' }

/** The version of this package, which its instrumentations report. */
export const PACKAGE_VERSION: string = pkg.version

/**
 * What a module definition needs from the instrumentation creating it (whose
 * wrap and unwrap methods are protected).
 */
export type ModuleShim = {
  wrap<T extends object, K extends keyof T>(
    target: T,
    name: K,
    wrapper: (original: T[K]) => T[K],
  ): void
  unwrap<T extends object>(target: T, name: keyof T): void
  diag: DiagLogger
}

/**
 * Runs instrumentation code where a failure would otherwise reach the
 * application (event listeners, diagnostics channel subscribers, wrappers),
 * logging it instead.
 */
export function runSafely(diag: DiagLogger, fn: () => void): void {
  safeExecuteInTheMiddle(
    fn,
    (err) => {
      if (err) diag.error('XRPC instrumentation failure', err)
    },
    true,
  )
}

// @NOTE Duck-typed rather than using instanceof, to avoid importing "node:http"
// from here (it must not be loaded before being instrumented).
export function isServerResponse(
  response: IncomingMessage | ServerResponse | object,
): response is ServerResponse {
  return 'req' in response && 'writeHead' in response
}
