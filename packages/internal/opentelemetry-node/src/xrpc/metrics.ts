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
  ATTR_XRPC_PROXIED,
  ATTR_XRPC_PROXY,
  METRIC_XRPC_SERVER_RESPONSE_ABORTED,
  METRIC_XRPC_SERVER_TIME_TO_HEADERS,
  XRPC_PROXY_UNKNOWN,
  type XrpcInput,
  type XrpcOutput,
} from '../conventions.js'
import { XrpcRequestState } from './request-state.js'
import { XRPC_CATCHALL_ROUTE } from './routes.js'
import type { XrpcMetricsOptions } from './types.js'

const TIME_TO_HEADERS_BUCKETS = [
  0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30,
]

/**
 * Records the XRPC server metrics: {@link METRIC_XRPC_SERVER_TIME_TO_HEADERS}
 * and {@link METRIC_XRPC_SERVER_RESPONSE_ABORTED}.
 *
 * @note The XrpcInstrumentation drives it: {@link startRequest} when a request
 * starts, and {@link endRequest} when its response closes. Its xrpc-server
 * patch fills in the request's input and output in between.
 */
export class XrpcMetricsRecorder {
  private readonly knownProxies: ReadonlySet<string>

  private timeToHeaders?: Histogram
  private aborted?: Counter

  constructor(options: XrpcMetricsOptions = {}) {
    this.knownProxies = new Set(options.knownProxies)
  }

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

  /** Records the metrics of a request whose response just closed. */
  endRequest(state: XrpcRequestState) {
    const { res, headersAt } = state
    const end = headersAt ?? performance.now()

    const proxy = this.getKnownProxy(res.req.headers['atproto-proxy'])
    const proxied = proxy !== undefined
    const input = getInput(state)
    const output = getOutput(state)

    const timeToHeaders: Attributes = { [ATTR_XRPC_PROXIED]: proxied }
    if (proxy) timeToHeaders[ATTR_XRPC_PROXY] = proxy
    if (input) timeToHeaders[ATTR_XRPC_INPUT] = input
    if (output) timeToHeaders[ATTR_XRPC_OUTPUT] = output
    if (headersAt !== undefined && res.statusCode >= 500) {
      timeToHeaders[ATTR_ERROR_TYPE] = String(res.statusCode)
    }
    this.timeToHeaders?.record((end - state.startedAt) / 1e3, timeToHeaders)

    if (!res.writableFinished) {
      const aborted: Attributes = {
        [ATTR_XRPC_PROXIED]: proxied,
        [ATTR_XRPC_ABORT_PHASE]:
          headersAt === undefined ? 'before_headers' : 'during_body',
        // @NOTE A response destroyed with an error was cut short by the server
        // (e.g. the stream its body was piped from failed). One the client
        // closed first has none: later failures can't destroy it again.
        [ATTR_XRPC_ABORT_BY]: res.errored ? 'server' : 'client',
      }
      if (proxy) aborted[ATTR_XRPC_PROXY] = proxy
      if (output) aborted[ATTR_XRPC_OUTPUT] = output
      this.aborted?.add(1, aborted)
    }
  }

  /**
   * The `xrpc.proxy` of a request on metrics, from its `atproto-proxy` header,
   * or `undefined` if it is not proxied (no header): the header if it is one
   * of {@link XrpcMetricsOptions.knownProxies}, or `unknown`.
   *
   * @note Any other value isn't reported: clients can make them up.
   */
  getKnownProxy(header: unknown): string | undefined {
    // @NOTE The PDS treats an empty header as a missing one
    if (!header) return undefined
    if (typeof header === 'string' && this.knownProxies.has(header)) {
      return header
    }
    return XRPC_PROXY_UNKNOWN
  }
}

/** Whether the `@atproto/xrpc-server` catchall served the request. */
function isCatchall(state: XrpcRequestState): boolean {
  // @NOTE The route is set by express itself (not its instrumentation) when it
  // enters the route, and left as is afterwards.
  const { route } = state.res.req as { route?: { path?: unknown } }
  return route?.path === XRPC_CATCHALL_ROUTE
}

function getInput(state: XrpcRequestState): XrpcInput | undefined {
  if (state.input) return state.input
  // The catchall forwards the request body as it arrives
  if (isCatchall(state)) {
    return state.res.req.method === 'POST' ? 'stream' : 'none'
  }
  return undefined
}

function getOutput(state: XrpcRequestState): XrpcOutput | undefined {
  const { res, headersAt } = state
  if (headersAt === undefined) return state.output

  const status = res.statusCode
  if (status >= 400) return 'error'
  // @NOTE 304 (Not Modified) is a 3xx, but not a redirect
  if (status >= 300 && status !== 304) return 'redirect'
  // The catchall streams the upstream response
  return state.output ?? (isCatchall(state) ? 'stream' : undefined)
}
