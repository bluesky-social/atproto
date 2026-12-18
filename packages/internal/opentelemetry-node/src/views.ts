import type { Attributes } from '@opentelemetry/api'
import {
  AggregationType,
  type IAttributesProcessor,
  type ViewOptions,
} from '@opentelemetry/sdk-metrics'
import {
  ATTR_SERVER_ADDRESS,
  ATTR_SERVER_PORT,
  METRIC_HTTP_CLIENT_REQUEST_DURATION,
} from './conventions.js'
import { hasAsciiUpperCase } from './strings.js'

export type ViewsOptions = {
  /**
   * The `server.address` values kept on `http.client.request.duration`. Other
   * addresses are reported as {@link OTHER_SERVER_ADDRESS} (without
   * `server.port`). An entry starting with a dot matches the addresses ending
   * with it (`.example.com` matches `api.example.com`); any other entry only
   * matches itself.
   *
   * Setting it also re-buckets that histogram to
   * {@link HTTP_CLIENT_DURATION_BUCKETS}.
   */
  httpClientAddressAllowlist?: Iterable<string>
  /**
   * Whether to keep the XRPC server metrics (`xrpc.server.*`), each limited to
   * {@link XRPC_SERVER_CARDINALITY_LIMIT} attribute sets (rather than the
   * SDK's default of 2000; other sets are reported in the SDK's
   * `otel.metric.overflow` series). `false` drops them. Kept by default.
   */
  xrpcMetrics?: boolean
}

/** Replaces the `server.address` of addresses that are not allowlisted. */
export const OTHER_SERVER_ADDRESS = '_OTHER'

/**
 * Bucket boundaries of `http.client.request.duration` when its addresses are
 * allowlisted, in seconds.
 *
 * @note Keeps 5, which alert rules select.
 */
export const HTTP_CLIENT_DURATION_BUCKETS = [
  0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30,
]

export const XRPC_SERVER_CARDINALITY_LIMIT = 1000

/**
 * The metric views (see the NodeSDK `views` option) the options call for.
 */
export function buildViews(options: ViewsOptions): ViewOptions[] {
  const views: ViewOptions[] = []

  if (options.httpClientAddressAllowlist) {
    views.push({
      instrumentName: METRIC_HTTP_CLIENT_REQUEST_DURATION,
      attributesProcessors: [
        createServerAddressAllowlistProcessor(
          options.httpClientAddressAllowlist,
        ),
      ],
      aggregation: {
        type: AggregationType.EXPLICIT_BUCKET_HISTOGRAM,
        options: { boundaries: HTTP_CLIENT_DURATION_BUCKETS },
      },
    })
  }

  views.push(
    options.xrpcMetrics === false
      ? {
          instrumentName: 'xrpc.server.*',
          aggregation: { type: AggregationType.DROP },
        }
      : {
          instrumentName: 'xrpc.server.*',
          aggregationCardinalityLimit: XRPC_SERVER_CARDINALITY_LIMIT,
        },
  )

  return views
}

export function createServerAddressAllowlistProcessor(
  allowlist: Iterable<string>,
): IAttributesProcessor {
  const exact = new Set<string>()
  const suffixes: string[] = []
  for (const entry of allowlist) {
    const normalized = entry.trim().toLowerCase()
    if (!normalized) continue
    if (normalized.startsWith('.')) suffixes.push(normalized)
    else exact.add(normalized)
  }

  const isAllowed = (address: string) => {
    // @NOTE Runs on every record: only lowercases the addresses that need it
    // (URL hostnames are lowercase)
    const normalized = hasAsciiUpperCase(address)
      ? address.toLowerCase()
      : address
    if (exact.has(normalized)) return true
    for (const suffix of suffixes) {
      if (normalized.endsWith(suffix)) return true
    }
    return false
  }

  return {
    process: (incoming: Attributes): Attributes => {
      const address = incoming[ATTR_SERVER_ADDRESS]
      if (typeof address !== 'string' || isAllowed(address)) return incoming

      const { [ATTR_SERVER_PORT]: _port, ...attributes } = incoming
      attributes[ATTR_SERVER_ADDRESS] = OTHER_SERVER_ADDRESS
      return attributes
    },
  }
}
