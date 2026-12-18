import {
  type Attributes,
  type DiagLogger,
  type Span,
  SpanKind,
  SpanStatusCode,
  type Tracer,
  context,
  trace,
} from '@opentelemetry/api'
import { ATTR_ERROR_TYPE, ATTR_XRPC_METHOD } from '../conventions.js'
import type { ModuleShim } from './utils.js'

// @NOTE What the instrumentations of the XRPC clients share

/** An XRPC call, as far as its client can tell before making it */
export type XrpcCall = {
  nsid: string
}

/** What a module definition of an XRPC client needs from its instrumentation */
export type XrpcClientModuleShim = ModuleShim & {
  /**
   * Traces an XRPC call, made by `fn`. A result that `getFailure` returns
   * something for is a failure.
   */
  traceCall<T>(
    call: XrpcCall,
    fn: () => Promise<T>,
    getFailure?: (result: T) => unknown,
  ): Promise<T>
}

/**
 * Makes the span of an XRPC call: a client span named after the method, the
 * parent of the span of the HTTP request(s) made for it.
 *
 * @note The span of the call ends when it settles. For calls that return a
 * stream, that is when the response headers are received.
 */
export function traceXrpcCall<T>(
  tracer: Tracer,
  call: XrpcCall,
  fn: () => Promise<T>,
  getFailure?: (result: T) => unknown,
): Promise<T> {
  const attributes: Attributes = { [ATTR_XRPC_METHOD]: call.nsid }

  const span = tracer.startSpan(call.nsid, {
    kind: SpanKind.CLIENT,
    attributes,
  })

  let promise: Promise<T>
  try {
    promise = context.with(trace.setSpan(context.active(), span), fn)
  } catch (err) {
    endSpan(span, err)
    throw err
  }
  return promise.then(
    (result) => {
      endSpan(span, getFailure?.(result))
      return result
    },
    (err: unknown) => {
      endSpan(span, err)
      throw err
    },
  )
}

function endSpan(span: Span, failure: unknown) {
  if (failure != null) {
    span.setStatus({
      code: SpanStatusCode.ERROR,
      message: failure instanceof Error ? failure.message : undefined,
    })
    span.setAttribute(ATTR_ERROR_TYPE, getErrorType(failure))
  }
  span.end()
}

/**
 * The XRPC error name of a failed call (e.g. `InvalidRequest`), or the name of
 * the error it failed with.
 */
function getErrorType(failure: unknown): string {
  const { error, name } = failure as { error?: unknown; name?: unknown }
  if (typeof error === 'string' && error) return error
  if (typeof name === 'string' && name) return name
  return '_OTHER'
}

/** Runs instrumentation code, logging (rather than throwing) its failure */
export function safely<T>(diag: DiagLogger, fn: () => T): T | undefined {
  try {
    return fn()
  } catch (err) {
    diag.error('XRPC instrumentation failure', err)
    return undefined
  }
}
