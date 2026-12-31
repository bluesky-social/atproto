export * from '@opentelemetry/semantic-conventions'

// @NOTE atproto-specific attribute keys, kept alongside the upstream re-export
// so consumers have a single import site for all resource/span attribute
// constants. Like the OTel ones, each means the same on every signal it is
// used on.
export const ATTR_XRPC_METHOD = 'xrpc.method'
/**
 * The service an XRPC request is proxied to (`did:...#<id>`). HTTP client
 * spans have the `atproto-proxy` header they send, as sent. A service that
 * forwards requests reports the services it forwards them to (e.g. the PDS,
 * whose metrics only have the known ones as is).
 */
export const ATTR_XRPC_PROXY = 'xrpc.proxy'

// @NOTE Attributes of the XRPC server metrics. Their values are enumerated
// below, so that they stay low-cardinality.
export const ATTR_XRPC_INPUT = 'xrpc.input'
export const ATTR_XRPC_OUTPUT = 'xrpc.output'
export const ATTR_XRPC_ABORT_PHASE = 'xrpc.abort.phase'
export const ATTR_XRPC_ABORT_BY = 'xrpc.abort.by'
/** The step of handling a request that failed, on the requests that did. */
export const ATTR_XRPC_PHASE = 'xrpc.phase'

export const XRPC_INPUT_VALUES = Object.freeze([
  'none',
  'buffered',
  'stream',
] as const)
export type XrpcInput = (typeof XRPC_INPUT_VALUES)[number]

export const XRPC_OUTPUT_VALUES = Object.freeze([
  'empty',
  'buffered',
  'stream',
  'redirect',
  'error',
] as const)
export type XrpcOutput = (typeof XRPC_OUTPUT_VALUES)[number]

export const XRPC_ABORT_PHASE_VALUES = Object.freeze([
  'before_headers',
  'during_body',
] as const)
export type XrpcAbortPhase = (typeof XRPC_ABORT_PHASE_VALUES)[number]

export const XRPC_ABORT_BY_VALUES = Object.freeze(['client', 'server'] as const)
export type XrpcAbortBy = (typeof XRPC_ABORT_BY_VALUES)[number]

/**
 * The steps of handling a request to an `@atproto/xrpc-server` method (`params`,
 * `auth`, `input`, `rate_limit`, `handler`, then `response`, which sends the
 * handler's output) or to its catchall (`routing`, `rate_limit`, `handler`).
 */
export const XRPC_PHASE_VALUES = Object.freeze([
  'routing',
  'params',
  'auth',
  'input',
  'rate_limit',
  'handler',
  'response',
] as const)
export type XrpcPhase = (typeof XRPC_PHASE_VALUES)[number]

/** Time from the start of an XRPC request to its response headers (s). */
export const METRIC_XRPC_SERVER_TIME_TO_HEADERS = 'xrpc.server.time_to_headers'
/** XRPC responses that were closed before being fully sent. */
export const METRIC_XRPC_SERVER_RESPONSE_ABORTED =
  'xrpc.server.response.aborted'

/**
 * Bucket boundaries of the request duration histograms (HTTP server and client
 * durations, XRPC time to headers), in seconds.
 *
 * @note Every boundary adds a series per attribute set and per process, so
 * the list is kept short. Alerts read the 2.5, 5 and 10 s buckets.
 */
export const DURATION_BUCKETS = [0.05, 0.25, 1, 2.5, 5, 10, 30]

// @NOTE Both halves of a bsync call set these, the AppView on its client
// metrics and bsync on its handler metrics, so that the two can be plotted on
// the same dimensions. They live here rather than in either package so neither
// side can drift.
export const ATTR_BSYNC_NAMESPACE = 'bsync.namespace'
export const ATTR_BSYNC_OPERATION = 'bsync.operation'

/**
 * Bucket boundaries recommended by the RPC metrics semantic convention, in
 * seconds.
 *
 * @see {@link https://opentelemetry.io/docs/specs/semconv/rpc/rpc-metrics/}
 */
export const RPC_CALL_DURATION_BUCKETS = [
  0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 7.5, 10,
]
