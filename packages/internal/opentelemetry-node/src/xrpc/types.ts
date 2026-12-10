import type { HttpInstrumentationConfig } from '@opentelemetry/instrumentation-http'

export type XrpcInstrumentationConfig = HttpInstrumentationConfig & {
  /** How the XRPC server metrics report the services requests target. */
  xrpcMetrics?: XrpcMetricsOptions
}

export type XrpcMetricsOptions = {
  /**
   * The known `atproto-proxy` header values (`did:...#<id>`, e.g.
   * `did:web:api.bsky.app#bsky_appview`): the `xrpc.proxy` of the XRPC server
   * metrics of requests proxied to one of them. Requests proxied anywhere else
   * are reported as `unknown`. None by default.
   */
  knownProxies?: Iterable<string>
}
