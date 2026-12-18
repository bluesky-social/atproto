import type { ServerResponse } from 'node:http'
import {
  type Attributes,
  type Counter,
  type Histogram,
  type Meter,
  ValueType,
} from '@opentelemetry/api'
import {
  ATTR_ERROR_TYPE,
  ATTR_XRPC_ABORT_BY,
  ATTR_XRPC_ABORT_PHASE,
  ATTR_XRPC_INPUT,
  ATTR_XRPC_OUTPUT,
  ATTR_XRPC_PHASE,
  METRIC_XRPC_SERVER_RESPONSE_ABORTED,
  METRIC_XRPC_SERVER_TIME_TO_HEADERS,
  type XrpcOutput,
} from '../conventions.js'
import { XrpcRequestState } from './request-state.js'

const TIME_TO_HEADERS_BUCKETS = [
  0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30,
]

/**
 * Records the XRPC server metrics: {@link METRIC_XRPC_SERVER_TIME_TO_HEADERS}
 * and {@link METRIC_XRPC_SERVER_RESPONSE_ABORTED}.
 *
 * @note The XrpcServerInstrumentation drives it: {@link startRequest} when a
 * request starts, and {@link endRequest} when its response closes. It fills in
 * the request's state in between, from what `@atproto/xrpc-server` reports.
 */
export class XrpcMetricsRecorder {
  private timeToHeaders?: Histogram
  private aborted?: Counter

  updateInstruments(meter: Meter) {
    this.timeToHeaders = meter.createHistogram(
      METRIC_XRPC_SERVER_TIME_TO_HEADERS,
      {
        description:
          'Time from the start of XRPC requests to their response headers (or to their closing, if they had none).',
        unit: 's',
        valueType: ValueType.DOUBLE,
        advice: { explicitBucketBoundaries: TIME_TO_HEADERS_BUCKETS },
      },
    )
    this.aborted = meter.createCounter(METRIC_XRPC_SERVER_RESPONSE_ABORTED, {
      description: 'XRPC responses closed before being fully sent.',
      valueType: ValueType.INT,
    })
  }

  /**
   * Creates the state of a request that just started, and records when its
   * headers are sent.
   *
   * @note Must run before the request is handled, and before anything else
   * wraps `res.writeHead()` (e.g. the on-headers package).
   */
  startRequest(res: ServerResponse): XrpcRequestState {
    const state = new XrpcRequestState(res)

    // @NOTE Node.js has no event for the headers being sent. They are sent
    // through writeHead(), which ServerResponse calls itself when the headers
    // are sent implicitly.
    const { writeHead } = res
    res.writeHead = function (this: ServerResponse) {
      state.headersAt ??= performance.now()
      // eslint-disable-next-line prefer-rest-params
      return writeHead.apply(this, arguments as any)
    } as ServerResponse['writeHead']

    return state
  }

  /**
   * Records the metrics of a request whose response just closed, if
   * `@atproto/xrpc-server` handled it.
   */
  endRequest(state: XrpcRequestState) {
    if (!state.route) return

    const { res, headersAt } = state
    const end = headersAt ?? performance.now()
    const output = getOutput(state)

    const timeToHeaders: Attributes = {}
    if (state.input) timeToHeaders[ATTR_XRPC_INPUT] = state.input
    if (output) timeToHeaders[ATTR_XRPC_OUTPUT] = output
    if (headersAt !== undefined && res.statusCode >= 400) {
      timeToHeaders[ATTR_ERROR_TYPE] = String(res.statusCode)
      timeToHeaders[ATTR_XRPC_PHASE] = state.phase
    }
    this.timeToHeaders?.record((end - state.startedAt) / 1e3, timeToHeaders)

    if (!res.writableFinished) {
      const aborted: Attributes = {
        [ATTR_XRPC_ABORT_PHASE]:
          headersAt === undefined ? 'before_headers' : 'during_body',
        // @NOTE A response destroyed with an error was cut short by the server
        // (e.g. the stream its body was piped from failed). One the client
        // closed first has none: later failures can't destroy it again.
        [ATTR_XRPC_ABORT_BY]: res.errored ? 'server' : 'client',
      }
      if (output) aborted[ATTR_XRPC_OUTPUT] = output
      this.aborted?.add(1, aborted)
    }
  }
}

/**
 * How the response of a request to a method was sent: from its status once
 * its headers are sent, or from its handler's output.
 */
function getOutput(state: XrpcRequestState): XrpcOutput | undefined {
  if (state.route !== 'method') return undefined

  const { res, headersAt } = state
  if (headersAt === undefined) return state.output

  const status = res.statusCode
  if (status >= 400) return 'error'
  // @NOTE 304 (Not Modified) is a 3xx, but not a redirect
  if (status >= 300 && status !== 304) return 'redirect'
  return state.output
}
