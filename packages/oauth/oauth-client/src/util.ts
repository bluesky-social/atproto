export type Awaitable<T> = T | PromiseLike<T>
export type Simplify<T> = { [K in keyof T]: T[K] } & NonNullable<unknown>

export const ifString = <V>(v: V) => (typeof v === 'string' ? v : undefined)

/**
 * Lists values (e.g. algorithm names) for an error message. They may come from
 * a server's metadata, so the list (to `max` entries) and each value are cut
 * short, and each value is quoted as an ASCII-only JSON string: a value can
 * neither forge a log line nor pass for several entries.
 */
export function formatList(values: readonly string[], max = 8): string {
  if (!values.length) return 'none'
  const shown = values.slice(0, max).map(quoteValue).join(', ')
  return values.length > max
    ? `${shown}, and ${values.length - max} more`
    : shown
}

function quoteValue(value: string): string {
  // JSON.stringify escapes control characters, quotes and backslashes; the
  // other characters outside printable ASCII (e.g. U+2028) are escaped here.
  const quoted = JSON.stringify(value.slice(0, 32)).replace(
    /[^\x20-\x7e]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )
  return value.length > 32 ? `${quoted}…` : quoted
}

/**
 * Returns an {@link AbortSignal} that aborts after `ms` milliseconds.
 *
 * Uses the native {@link AbortSignal.timeout} when available, and otherwise
 * falls back to an {@link AbortController} + `setTimeout`. The static
 * `AbortSignal.timeout` method is not implemented in every runtime this package
 * targets (notably React Native / Expo), so relying on it directly throws a
 * `TypeError: AbortSignal.timeout is not a function` at runtime.
 *
 * @see {@link https://github.com/facebook/react-native/issues/42042}
 */
export function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms)
  }

  const controller = new AbortController()
  setTimeout(() => controller.abort(timeoutError(ms)), ms)
  return controller.signal
}

/**
 * Builds the reason used to abort a {@link timeoutSignal} fallback. Mirrors the
 * native `AbortSignal.timeout` behaviour (a `TimeoutError` `DOMException`) when
 * `DOMException` is available, and degrades to a plain `Error` in runtimes that
 * lack it.
 */
function timeoutError(ms: number): Error {
  return buildAbortReason(
    `The operation timed out after ${ms} ms`,
    'TimeoutError',
  )
}

function buildAbortReason(message: string, name: string): Error {
  // Fallback for runtimes without a DOMException (React Native)
  if (typeof DOMException !== 'function') {
    return Object.assign(new Error(message), { name })
  }

  return new DOMException(message, name)
}

export function combineSignals(
  signals: readonly (AbortSignal | undefined)[],
): AbortController & Disposable {
  const controller = new DisposableAbortController()

  const onAbort = function (this: AbortSignal, _event: Event) {
    const reason = new Error('This operation was aborted', {
      cause: this.reason,
    })

    controller.abort(reason)
  }

  try {
    for (const sig of signals) {
      if (sig) {
        sig.throwIfAborted()
        sig.addEventListener('abort', onAbort, { signal: controller.signal })
      }
    }

    return controller
  } catch (err) {
    controller.abort(err)
    throw err
  }
}

/**
 * Allows using {@link AbortController} with the `using` keyword, in order to
 * automatically abort them once the execution block ends.
 */
class DisposableAbortController extends AbortController implements Disposable {
  [Symbol.dispose]() {
    this.abort(new Error('AbortController was disposed'))
  }
}
