import type { Attributes } from '@opentelemetry/api'
import {
  type AggregationOption,
  AggregationType,
  type IAttributesProcessor,
  type ViewOptions,
} from '@opentelemetry/sdk-metrics'
import {
  ATTR_SERVER_ADDRESS,
  ATTR_SERVER_PORT,
  DURATION_BUCKETS,
  METRIC_HTTP_CLIENT_REQUEST_DURATION,
  METRIC_HTTP_SERVER_REQUEST_DURATION,
} from './conventions.js'
import { OTHER_SERVER_ADDRESS } from './untrusted-destination.js'

export type ViewsOptions = {
  /**
   * Whether to keep the XRPC server metrics (`xrpc.server.*`), each limited to
   * {@link XRPC_SERVER_CARDINALITY_LIMIT} attribute sets (rather than the
   * SDK's default of 2000; other sets are reported in the SDK's
   * `otel.metric.overflow` series). `false` drops them. Kept by default.
   */
  xrpcMetrics?: boolean
}

export const XRPC_SERVER_CARDINALITY_LIMIT = 1000

/**
 * The HTTP instrumentations advise the bucket boundaries of the HTTP semantic
 * conventions (15 buckets), and have no option to change them.
 */
const durationAggregation: AggregationOption = {
  type: AggregationType.EXPLICIT_BUCKET_HISTOGRAM,
  options: { boundaries: DURATION_BUCKETS },
}

/**
 * The metric views (see the NodeSDK `views` option) the options call for.
 */
export function buildViews(options: ViewsOptions): ViewOptions[] {
  // @NOTE An instrument matched by several views is exported once per view:
  // each instrument has a single view here.
  return [
    {
      instrumentName: METRIC_HTTP_SERVER_REQUEST_DURATION,
      aggregation: durationAggregation,
    },
    {
      instrumentName: METRIC_HTTP_CLIENT_REQUEST_DURATION,
      aggregation: durationAggregation,
      attributesProcessors: [otherServerAddressProcessor],
    },
    options.xrpcMetrics === false
      ? {
          instrumentName: 'xrpc.server.*',
          aggregation: { type: AggregationType.DROP },
        }
      : {
          instrumentName: 'xrpc.server.*',
          aggregationCardinalityLimit: XRPC_SERVER_CARDINALITY_LIMIT,
        },
  ]
}

/**
 * Drops the `server.port` of the requests whose `server.address` is
 * {@link OTHER_SERVER_ADDRESS}, as the port of a destination users chose is
 * theirs to choose too.
 */
export const otherServerAddressProcessor: IAttributesProcessor = {
  process: (incoming: Attributes): Attributes => {
    if (
      incoming[ATTR_SERVER_ADDRESS] !== OTHER_SERVER_ADDRESS ||
      !(ATTR_SERVER_PORT in incoming)
    ) {
      return incoming
    }

    const { [ATTR_SERVER_PORT]: _port, ...attributes } = incoming
    return attributes
  },
}
