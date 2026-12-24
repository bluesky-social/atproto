import type {
  TracingChannel,
  TracingChannelSubscribers,
} from 'node:diagnostics_channel'
import {
  type ContextManagementToken,
  type DiagLogger,
  type Span,
  context,
  trace,
} from '@opentelemetry/api'
import { runSafely } from './utils.js'

/**
 * How {@link subscribeSpans} records the span of an operation, from the context
 * object the operation was traced with.
 */
export type TracingChannelSpanOptions<M extends object> = {
  /** Starts the span of an operation, or returns `undefined` to not record it. */
  startSpan(message: M): Span | undefined
  /**
   * Runs before the span of an operation ends, once the operation settled: the
   * `error` or `result` of the message says how.
   */
  endSpan?(span: Span, message: M & { error?: unknown; result?: unknown }): void
}

type SpanState = {
  span: Span
  /** Restores the context of the caller, until the operation returned. */
  token?: ContextManagementToken
  /** Whether the operation threw before returning a promise. */
  threw?: boolean
}

/**
 * Records a span for each operation traced on `channel` with `tracePromise()`,
 * and makes it the active span while the operation runs, so that the spans
 * started meanwhile (e.g. by the requests or queries the operation makes) are
 * its children.
 *
 * @returns A function that stops recording the operations that start after it
 * is called, and unsubscribes from the channel once those that started before
 * have settled, so that their spans end and the context of their callers is
 * restored.
 *
 * @note Operations traced with `traceSync()` or `traceCallback()` are not
 * supported: their events come in a different order.
 */
export function subscribeSpans<M extends object>(
  channel: TracingChannel<unknown, M>,
  options: TracingChannelSpanOptions<M>,
  diag: DiagLogger,
): () => void {
  const states = new WeakMap<M, SpanState>()
  let subscribed = true
  /** The operations whose span has not ended yet */
  let pending = 0

  const endSpan = (message: M & { error?: unknown; result?: unknown }) => {
    const state = states.get(message)
    if (!state) return
    states.delete(message)
    runSafely(diag, () => options.endSpan?.(state.span, message))
    state.span.end()
    if (--pending === 0 && !subscribed) channel.unsubscribe(subscribers)
  }

  // @NOTE tracePromise() publishes "start", calls the operation, and publishes
  // "end" once the operation returned its promise, all synchronously. The
  // context attached on "start" is the one in which the operation runs, which
  // its asynchronous continuations inherit. "end" restores the context of the
  // caller. The operation settles later, with "asyncEnd", after "error" if it
  // rejected. An operation that throws instead gets "error" before "end", and
  // no "asyncEnd".
  const subscribers: TracingChannelSubscribers<M> = {
    start(message) {
      if (!subscribed) return
      runSafely(diag, () => {
        const span = options.startSpan(message)
        if (!span) return
        const token = context.attach(trace.setSpan(context.active(), span))
        states.set(message, { span, token })
        pending++
      })
    },
    end(message) {
      const state = states.get(message)
      if (!state) return
      state.token?.dispose()
      state.token = undefined
      if (state.threw) endSpan(message)
    },
    asyncStart() {},
    asyncEnd(message) {
      endSpan(message)
    },
    error(message) {
      const state = states.get(message)
      if (state?.token) state.threw = true
    },
  }

  channel.subscribe(subscribers)
  return () => {
    if (!subscribed) return
    subscribed = false
    if (pending === 0) channel.unsubscribe(subscribers)
  }
}
