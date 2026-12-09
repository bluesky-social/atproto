export * from '@opentelemetry/semantic-conventions'

// @NOTE atproto-specific attribute keys, kept alongside the upstream re-export
// so consumers have a single import site for all resource/span attribute
// constants.
export const ATTR_XRPC_METHOD = 'xrpc.method'
export const ATTR_XRPC_PROXIED = 'xrpc.proxied'
export const ATTR_XRPC_PROXY = 'xrpc.proxy'

// @NOTE Attributes of the XRPC server metrics (see XrpcMetricsOptions). Their
// values are enumerated below, so that they stay low-cardinality.
export const ATTR_XRPC_MODE = 'xrpc.mode'
export const ATTR_XRPC_SERVICE = 'xrpc.service'
export const ATTR_XRPC_INPUT = 'xrpc.input'
export const ATTR_XRPC_OUTPUT = 'xrpc.output'
export const ATTR_XRPC_ABORT_PHASE = 'xrpc.abort.phase'
export const ATTR_XRPC_ABORT_BY = 'xrpc.abort.by'

/**
 * How a request was served, by precedence:
 * - `proxy`: by the XRPC catchall, for a request with an `atproto-proxy`
 *   header (asking it to be forwarded to another service);
 * - `forward`: by a method handler that forwarded it to another service;
 * - `local_upstream`: by a method handler that called another service before
 *   responding;
 * - `local`: by a method handler, without calling other services.
 */
export const XRPC_MODE_VALUES = [
  'proxy',
  'forward',
  'local_upstream',
  'local',
] as const
export type XrpcMode = (typeof XRPC_MODE_VALUES)[number]

/**
 * The service a `proxy` or `forward` request targets, from its
 * `atproto-proxy` header: `default` without the header, `other` for an
 * unknown service.
 */
export const XRPC_SERVICE_DEFAULT = 'default'
export const XRPC_SERVICE_OTHER = 'other'

export const XRPC_INPUT_VALUES = ['none', 'buffered', 'stream'] as const
export type XrpcInput = (typeof XRPC_INPUT_VALUES)[number]

export const XRPC_OUTPUT_VALUES = [
  'empty',
  'buffered',
  'stream',
  'redirect',
  'error',
] as const
export type XrpcOutput = (typeof XRPC_OUTPUT_VALUES)[number]

export const XRPC_ABORT_PHASE_VALUES = [
  'before_headers',
  'during_body',
] as const
export type XrpcAbortPhase = (typeof XRPC_ABORT_PHASE_VALUES)[number]

export const XRPC_ABORT_BY_VALUES = ['client', 'server'] as const
export type XrpcAbortBy = (typeof XRPC_ABORT_BY_VALUES)[number]

/** Time from the start of an XRPC request to its response headers (s). */
export const METRIC_XRPC_SERVER_TIME_TO_HEADERS = 'xrpc.server.time_to_headers'
/**
 * {@link METRIC_XRPC_SERVER_TIME_TO_HEADERS}, minus the time spent waiting for
 * other services (s).
 */
export const METRIC_XRPC_SERVER_SELF_TIME = 'xrpc.server.self_time'
/** XRPC responses that were closed before being fully sent. */
export const METRIC_XRPC_SERVER_RESPONSE_ABORTED =
  'xrpc.server.response.aborted'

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
