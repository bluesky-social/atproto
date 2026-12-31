import {
  subscribe,
  tracingChannel,
  unsubscribe,
} from 'node:diagnostics_channel'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { type Span, SpanStatusCode, context } from '@opentelemetry/api'
import { RPCType, getRPCMetadata } from '@opentelemetry/core'
import {
  InstrumentationBase,
  type InstrumentationConfig,
} from '@opentelemetry/instrumentation'
import {
  ATTR_ERROR_TYPE,
  ATTR_XRPC_METHOD,
  ATTR_XRPC_PHASE,
  type XrpcInput,
  type XrpcOutput,
} from '../conventions.js'
import { XrpcMetricsRecorder } from './metrics.js'
import { type XrpcRoute, getXrpcRequestState } from './request-state.js'
import { subscribeSpans } from './tracing-channel.js'
import { PACKAGE_VERSION, runSafely } from './utils.js'

export type XrpcServerInstrumentationConfig = InstrumentationConfig

/** The methods of the XRPC requests (CORS preflights are left out) */
const XRPC_HTTP_METHODS = new Set(['GET', 'POST', 'HEAD'])

/**
 * Published by Node.js for every request an HTTP server receives, before it
 * emits it.
 *
 * @see {@link https://nodejs.org/api/diagnostics_channel.html#http}
 */
const REQUEST_START_CHANNEL = 'http.server.request.start'

type RequestStartMessage = {
  request: IncomingMessage
  response: ServerResponse
}

// @NOTE The diagnostics channels of "@atproto/xrpc-server" (see its
// XRPC_REQUEST_CHANNEL and XRPC_STEP_CHANNELS), typed locally: importing it
// would load express before it is instrumented.

/**
 * Published by `@atproto/xrpc-server` when one of its methods or its catchall
 * starts handling a request.
 */
const XRPC_REQUEST_CHANNEL = '@atproto/xrpc-server:request'

type XrpcRequestMessage = {
  req: IncomingMessage
  res: ServerResponse
  route: XrpcRoute
  /** The method's NSID as registered, or the one requested from the catchall */
  nsid: string | undefined
}

/**
 * The steps of handling a request, each traced by `@atproto/xrpc-server` on
 * the tracing channel `@atproto/xrpc-server:<step>` with `tracePromise()`.
 */
const XRPC_STEPS = ['auth', 'input', 'rate_limit', 'handler'] as const
type XrpcStep = (typeof XRPC_STEPS)[number]

type XrpcStepMessage = {
  req: IncomingMessage
  res: ServerResponse
  result?: unknown
  error?: unknown
}

/**
 * Instruments the requests that `@atproto/xrpc-server` handles (with one of
 * its methods, or its catchall), from the diagnostics channels it publishes
 * on:
 * - their HTTP server span gets `xrpc.method` (the requested NSID), the route
 *   of the method (`/xrpc/<nsid>`) as "http.route", and `xrpc.phase` when they
 *   fail;
 * - each step of their handling (`auth`, `input`, `rate_limit`, `handler`) gets
 *   a span (`xrpc.<step>`), the parent of the spans started while it runs;
 * - they get the XRPC server metrics (`xrpc.server.*`).
 *
 * @note It relies on the HTTP instrumentation for the HTTP server spans and
 * "http.route", but not for the XRPC server metrics.
 */
export class XrpcServerInstrumentation extends InstrumentationBase<XrpcServerInstrumentationConfig> {
  // @NOTE "declare": set from the base class constructor (see
  // _updateMetricInstruments() and enable()), so must not be reset once it
  // returns.
  declare private recorder?: XrpcMetricsRecorder
  declare private unsubscribers?: Array<() => void>

  constructor(config: XrpcServerInstrumentationConfig = {}) {
    super(
      '@atproto-labs/opentelemetry-node/xrpc-server',
      PACKAGE_VERSION,
      config,
    )
  }

  /** @note Also called by the base class constructor. */
  protected override _updateMetricInstruments() {
    this.recorder ??= new XrpcMetricsRecorder()
    this.recorder.updateInstruments(this.meter)
  }

  /** No module is patched: `@atproto/xrpc-server` reports what it does. */
  protected override init() {
    return []
  }

  /** @note Also called by the base class constructor. */
  override enable() {
    super.enable()
    this.unsubscribers ??= [
      subscribeChannel(REQUEST_START_CHANNEL, (message) => {
        this.onRequestStart(message as RequestStartMessage)
      }),
      subscribeChannel(XRPC_REQUEST_CHANNEL, (message) => {
        this.onXrpcRequest(message as XrpcRequestMessage)
      }),
      ...XRPC_STEPS.map((step) => this.subscribeStep(step)),
    ]
  }

  override disable() {
    super.disable()
    if (this.unsubscribers) {
      for (const unsubscribe of this.unsubscribers) unsubscribe()
      this.unsubscribers = undefined
    }
  }

  /**
   * Starts the XRPC request state of the requests to XRPC paths, and records
   * their XRPC server metrics when their response closes.
   *
   * @note Node.js publishes the start of a request before emitting it, so this
   * runs before the request is handled, and before the HTTP instrumentation
   * sees it: the "close" listener added here runs before the one it adds,
   * from which it records the HTTP server metrics and ends the span (with the
   * route and attributes set here).
   */
  private onRequestStart({ request, response }: RequestStartMessage) {
    // @NOTE Node.js would rethrow a subscriber's failure as an uncaught
    // exception
    runSafely(this._diag, () => {
      const { method, url } = request
      if (!method || !XRPC_HTTP_METHODS.has(method)) return
      // @NOTE Any path under /xrpc/, as xrpc-server's catchall also handles
      // those that aren't an NSID (and rejects them). Only the requests
      // xrpc-server reports handling are recorded.
      if (!url?.startsWith('/xrpc/')) return

      const { recorder } = this
      const state = recorder?.startRequest(response)
      if (!state) return
      response.once('close', () => {
        runSafely(this._diag, () => {
          const { route, httpRoute, rpcMetadata } = state
          if (route && rpcMetadata?.type === RPCType.HTTP) {
            if (httpRoute) rpcMetadata.route = httpRoute
            if (state.headersAt !== undefined && response.statusCode >= 400) {
              rpcMetadata.span.setAttribute(ATTR_XRPC_PHASE, state.phase)
            }
          }
          recorder?.endRequest(state)
        })
      })
    })
  }

  /** A request one of the methods of xrpc-server, or its catchall, handles */
  private onXrpcRequest({ req, route, nsid }: XrpcRequestMessage) {
    runSafely(this._diag, () => {
      // @NOTE The span of the HTTP instrumentation (from the RPC metadata), not
      // the active span, which may be one of the express instrumentation
      const rpcMetadata = getRPCMetadata(context.active())
      if (nsid && rpcMetadata?.type === RPCType.HTTP) {
        rpcMetadata.span.setAttribute(ATTR_XRPC_METHOD, nsid)
      }

      const state = getXrpcRequestState(req)
      if (!state) return
      state.route = route
      state.rpcMetadata = rpcMetadata
      // @NOTE The method as registered, which the URL may spell differently
      // (express routes are case-insensitive). xrpc-server registers a route
      // for each of its methods, so the methods a service registers bound the
      // cardinality, whatever NSIDs clients make up.
      if (route === 'method' && nsid) state.httpRoute = `/xrpc/${nsid}`
    })
  }

  private subscribeStep(step: XrpcStep): () => void {
    return subscribeSpans<XrpcStepMessage>(
      tracingChannel(`@atproto/xrpc-server:${step}`),
      {
        startSpan: () => this.tracer.startSpan(`xrpc.${step}`),
        endSpan: (span, message) => onStepEnd(step, span, message),
      },
      this._diag,
    )
  }
}

function subscribeChannel(
  name: string,
  listener: (message: unknown) => void,
): () => void {
  subscribe(name, listener)
  return () => unsubscribe(name, listener)
}

/** Records how a step of handling a request settled. */
function onStepEnd(step: XrpcStep, span: Span, message: XrpcStepMessage) {
  const state = getXrpcRequestState(message.req)

  if ('error' in message) {
    if (state) {
      state.failedStep ??= step
      if (step === 'handler' && state.route === 'method') state.output = 'error'
    }
    recordStepError(span, message.error, message.res)
  } else if (state) {
    if (step === 'input') {
      state.input = classifyInput(message.result)
    } else if (step === 'handler') {
      state.handled = true
      if (state.route === 'method')
        state.output = classifyOutput(message.result)
    }
  }
}

/**
 * Sets the status of the request the error is answered with as the
 * `error.type` of the span of the step that failed with it. Only server
 * errors (5xx) make it an error span, so that the failures that clients cause
 * (4xx) are easily told apart.
 *
 * @note An error after the client disconnected is not reported: the request is
 * not answered with it.
 */
function recordStepError(span: Span, error: unknown, res: ServerResponse) {
  if (res.destroyed && !res.writableFinished && !res.errored) return

  const status = getErrorStatus(error)
  span.setAttribute(ATTR_ERROR_TYPE, String(status))
  if (status >= 500) {
    if (error instanceof Error) span.recordException(error)
    span.setStatus({
      code: SpanStatusCode.ERROR,
      message: error instanceof Error ? error.message : undefined,
    })
  }
}

/**
 * The status of an error (e.g. an `XRPCError` of `@atproto/xrpc-server`), or
 * 500 if it has none.
 */
function getErrorStatus(error: unknown): number {
  if (error != null && typeof error === 'object') {
    const { statusCode, status } = error as {
      statusCode?: unknown
      status?: unknown
    }
    for (const value of [statusCode, status]) {
      if (typeof value === 'number' && value >= 400 && value < 600) {
        return value
      }
    }
  }
  return 500
}

function classifyInput(input: unknown): XrpcInput {
  if (input == null) return 'none'
  const { body } = input as { body?: unknown }
  return isStream(body) ? 'stream' : 'buffered'
}

/**
 * Whether the output of a method's handler is sent as a stream, or from a
 * buffer.
 *
 * @note Redirects and errors are told from the status of the response.
 */
function classifyOutput(output: unknown): XrpcOutput {
  if (!output) return 'empty'
  const { stream, body } = output as { stream?: unknown; body?: unknown }
  return isStream(stream) || isStream(body) ? 'stream' : 'buffered'
}

// @NOTE Duck-typed: the stream may come from another realm or package
function isStream(value: unknown): boolean {
  return (
    value != null &&
    typeof value === 'object' &&
    typeof (value as { pipe?: unknown }).pipe === 'function' &&
    typeof (value as { on?: unknown }).on === 'function'
  )
}
