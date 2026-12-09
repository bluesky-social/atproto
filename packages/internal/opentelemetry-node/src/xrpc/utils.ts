import type { DiagLogger } from '@opentelemetry/api'
import { safeExecuteInTheMiddle } from '@opentelemetry/instrumentation'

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
