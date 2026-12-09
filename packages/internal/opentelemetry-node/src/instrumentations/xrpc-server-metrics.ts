import type { IncomingHttpHeaders, ServerResponse } from 'node:http'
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
  ATTR_XRPC_MODE,
  ATTR_XRPC_OUTPUT,
  ATTR_XRPC_SERVICE,
  METRIC_XRPC_SERVER_RESPONSE_ABORTED,
  METRIC_XRPC_SERVER_SELF_TIME,
  METRIC_XRPC_SERVER_TIME_TO_HEADERS,
  XRPC_SERVICE_DEFAULT,
  XRPC_SERVICE_OTHER,
  type XrpcInput,
  type XrpcMode,
  type XrpcOutput,
} from '../conventions.js'
import { XrpcRequestState, attachXrpcRequestState } from '../xrpc-request.js'

export type XrpcMetricsOptions = {
  /**
   * DIDs of the services whose `atproto-proxy` service ids are reported in
   * `xrpc.service` (see {@link serviceIds}). Requests proxied to any other DID
   * are reported as `other`. When omitted, the DID is not checked.
   */
  serviceDids?: Iterable<string>
  /**
   * Maps the service id of an `atproto-proxy` header (`did:...#<id>`) to the
   * `xrpc.service` it is reported as. Ids not listed here are reported as
   * `other`. Defaults to {@link DEFAULT_XRPC_SERVICE_IDS}.
   */
  serviceIds?: Record<string, string>
}

export const DEFAULT_XRPC_SERVICE_IDS: Readonly<Record<string, string>> = {
  bsky_appview: 'appview',
  bsky_chat: 'chat',
  atproto_labeler: 'labeler',
  bsky_fg: 'feedgen',
  bsky_notif: 'notif',
}

/**
 * The express route of the requests served by the `@atproto/xrpc-server`
 * catchall (which the PDS uses to proxy requests).
 */
export const XRPC_CATCHALL_ROUTE = '/xrpc/:nsid'

const TIME_TO_HEADERS_BUCKETS = [
  0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30,
]
const SELF_TIME_BUCKETS = [0.01, 0.05, 0.25, 1, 2.5, 5, 10, 30]

/**
 * Records the XRPC server metrics: {@link METRIC_XRPC_SERVER_TIME_TO_HEADERS},
 * {@link METRIC_XRPC_SERVER_SELF_TIME} and
 * {@link METRIC_XRPC_SERVER_RESPONSE_ABORTED}.
 *
 * @note The http instrumentation drives it: {@link startRequest} when a
 * request starts, and {@link endRequest} when its response closes. The other
 * instrumentations fill in the request's state in between.
 */
export class XrpcServerMetrics {
  private readonly serviceDids?: ReadonlySet<string>
  private readonly serviceIds: ReadonlyMap<string, string>

  private timeToHeaders?: Histogram
  private selfTime?: Histogram
  private aborted?: Counter

  constructor(options: XrpcMetricsOptions = {}) {
    this.serviceDids = options.serviceDids
      ? new Set(options.serviceDids)
      : undefined
    this.serviceIds = new Map(
      Object.entries(options.serviceIds ?? DEFAULT_XRPC_SERVICE_IDS),
    )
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
    this.selfTime = meter.createHistogram(METRIC_XRPC_SERVER_SELF_TIME, {
      description:
        'Time from the start of XRPC requests to their response headers, minus the time spent waiting for other services.',
      unit: 's',
      valueType: ValueType.DOUBLE,
      advice: { explicitBucketBoundaries: SELF_TIME_BUCKETS },
    })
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
  startRequest(res: ServerResponse, rpcMetadata: object): XrpcRequestState {
    const state = new XrpcRequestState(
      res,
      this.classifyService(res.req.headers),
    )
    attachXrpcRequestState(state, rpcMetadata, res, res.req)

    // @NOTE Node.js has no event for the headers being sent. They are sent
    // through writeHead(), which ServerResponse calls itself when the headers
    // are sent implicitly.
    const { writeHead } = res
    res.writeHead = function (this: ServerResponse) {
      if (state.headersAt === undefined) state.onHeaders(performance.now())
      // eslint-disable-next-line prefer-rest-params
      return writeHead.apply(this, arguments as any)
    } as ServerResponse['writeHead']

    return state
  }

  /** Records the metrics of a request whose response just closed. */
  endRequest(state: XrpcRequestState) {
    const closedAt = performance.now()
    const { res, headersAt } = state
    const end = headersAt ?? closedAt

    const mode = getMode(state)
    const service =
      mode === 'proxy' || mode === 'forward' ? state.service : undefined
    const input = getInput(state, mode)
    const output = getOutput(state, mode)

    const timeToHeaders: Attributes = { [ATTR_XRPC_MODE]: mode }
    if (service) timeToHeaders[ATTR_XRPC_SERVICE] = service
    if (input) timeToHeaders[ATTR_XRPC_INPUT] = input
    if (output) timeToHeaders[ATTR_XRPC_OUTPUT] = output
    if (headersAt !== undefined && res.statusCode >= 500) {
      timeToHeaders[ATTR_ERROR_TYPE] = String(res.statusCode)
    }
    this.timeToHeaders?.record((end - state.startedAt) / 1e3, timeToHeaders)

    const selfTime: Attributes = { [ATTR_XRPC_MODE]: mode }
    if (input) selfTime[ATTR_XRPC_INPUT] = input
    if (output) selfTime[ATTR_XRPC_OUTPUT] = output
    // @NOTE The upstream time is clipped to the headers, so self time can't
    // be negative, but float rounding could still make it slightly so.
    const upstreamTime =
      headersAt !== undefined
        ? state.upstreamTimeAtHeaders
        : state.upstreamTimeAt(closedAt)
    this.selfTime?.record(
      Math.max(0, end - state.startedAt - upstreamTime) / 1e3,
      selfTime,
    )

    if (!res.writableFinished) {
      const aborted: Attributes = {
        [ATTR_XRPC_MODE]: mode,
        [ATTR_XRPC_ABORT_PHASE]:
          headersAt === undefined ? 'before_headers' : 'during_body',
        [ATTR_XRPC_ABORT_BY]: state.failedAfterHeaders ? 'server' : 'client',
      }
      if (service) aborted[ATTR_XRPC_SERVICE] = service
      if (output) aborted[ATTR_XRPC_OUTPUT] = output
      this.aborted?.add(1, aborted)
    }
  }

  /**
   * The `xrpc.service` of a request: the service id of its `atproto-proxy`
   * header (`did:...#<id>`), mapped through {@link XrpcMetricsOptions}.
   *
   * @note The DID never becomes an attribute: any client can make one up.
   */
  classifyService(headers: IncomingHttpHeaders): string {
    const header = headers['atproto-proxy']
    // @NOTE The PDS treats an empty header as a missing one
    if (!header) return XRPC_SERVICE_DEFAULT
    if (typeof header !== 'string') return XRPC_SERVICE_OTHER

    const hashIndex = header.indexOf('#')
    if (hashIndex <= 0) return XRPC_SERVICE_OTHER
    if (this.serviceDids && !this.serviceDids.has(header.slice(0, hashIndex))) {
      return XRPC_SERVICE_OTHER
    }

    return (
      this.serviceIds.get(header.slice(hashIndex + 1)) ?? XRPC_SERVICE_OTHER
    )
  }
}

function getMode(state: XrpcRequestState): XrpcMode {
  // @NOTE The route is set by express itself (not its instrumentation) when it
  // enters the route, and left as is afterwards.
  const { route } = state.res.req as { route?: { path?: unknown } }
  if (route?.path === XRPC_CATCHALL_ROUTE) return 'proxy'
  if (state.forwarded) return 'forward'
  if (state.calledUpstream) return 'local_upstream'
  return 'local'
}

function getInput(
  state: XrpcRequestState,
  mode: XrpcMode,
): XrpcInput | undefined {
  if (state.input) return state.input
  // The catchall forwards the request body as it arrives
  if (mode === 'proxy')
    return state.res.req.method === 'POST' ? 'stream' : 'none'
  return undefined
}

function getOutput(
  state: XrpcRequestState,
  mode: XrpcMode,
): XrpcOutput | undefined {
  const { res, headersAt } = state
  if (headersAt === undefined) return state.output

  const status = res.statusCode
  if (status >= 400) return 'error'
  // @NOTE 304 (Not Modified) is a 3xx, but not a redirect
  if (status >= 300 && status !== 304) return 'redirect'
  // The catchall streams the upstream response
  return state.output ?? (mode === 'proxy' ? 'stream' : undefined)
}
