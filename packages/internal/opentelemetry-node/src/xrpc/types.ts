import type { HttpInstrumentationConfig } from '@opentelemetry/instrumentation-http'

export type XrpcInstrumentationConfig = HttpInstrumentationConfig & {
  /** How the XRPC server metrics report the services requests target. */
  xrpcMetrics?: XrpcMetricsOptions
}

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

/** Ends an upstream call, telling whether it failed. Idempotent. */
export type UpstreamCallEnd = (failed?: boolean) => void
