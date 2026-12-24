import {
  type HistogramMetricData,
  MeterProvider,
  MetricReader,
} from '@opentelemetry/sdk-metrics'
import { describe, expect, it, test } from 'vitest'
import {
  ATTR_SERVER_ADDRESS,
  ATTR_SERVER_PORT,
  DURATION_BUCKETS,
  METRIC_HTTP_CLIENT_REQUEST_DURATION,
  METRIC_HTTP_SERVER_REQUEST_DURATION,
  METRIC_XRPC_SERVER_TIME_TO_HEADERS,
} from './conventions.js'
import { OTHER_SERVER_ADDRESS } from './untrusted-destination.js'
import {
  XRPC_SERVER_CARDINALITY_LIMIT,
  buildViews,
  otherServerAddressProcessor,
} from './views.js'

class TestMetricReader extends MetricReader {
  protected async onForceFlush() {}
  protected async onShutdown() {}
}

async function collectHistogram(reader: MetricReader, name: string) {
  const { resourceMetrics } = await reader.collect()
  const metric = resourceMetrics.scopeMetrics
    .flatMap((s) => s.metrics)
    .find((m) => m.descriptor.name === name) as HistogramMetricData | undefined
  return metric?.dataPoints ?? []
}

describe('otherServerAddressProcessor', () => {
  it('drops the port of the other server address', () => {
    expect(
      otherServerAddressProcessor.process({
        [ATTR_SERVER_ADDRESS]: OTHER_SERVER_ADDRESS,
        [ATTR_SERVER_PORT]: 8080,
        'http.request.method': 'GET',
      }),
    ).toEqual({
      [ATTR_SERVER_ADDRESS]: OTHER_SERVER_ADDRESS,
      'http.request.method': 'GET',
    })
  })

  test.each([
    {
      note: 'another server address',
      attributes: {
        [ATTR_SERVER_ADDRESS]: 'api.bsky.app',
        [ATTR_SERVER_PORT]: 443,
      },
    },
    {
      note: 'the other server address, without port',
      attributes: { [ATTR_SERVER_ADDRESS]: OTHER_SERVER_ADDRESS },
    },
    { note: 'no server address', attributes: { [ATTR_SERVER_PORT]: 443 } },
  ])('keeps the attributes of $note', ({ attributes }) => {
    expect(otherServerAddressProcessor.process(attributes)).toBe(attributes)
  })
})

describe('DURATION_BUCKETS', () => {
  it('has fewer buckets than the HTTP semantic conventions advise (15)', () => {
    // One bucket per boundary, plus +Inf
    expect(DURATION_BUCKETS.length + 1).toBeLessThan(15)
  })

  it('keeps the boundaries alerts read', () => {
    expect(DURATION_BUCKETS).toEqual(expect.arrayContaining([2.5, 5, 10]))
  })
})

describe(buildViews, () => {
  test.each([
    METRIC_HTTP_SERVER_REQUEST_DURATION,
    METRIC_HTTP_CLIENT_REQUEST_DURATION,
  ])(
    'records %s with the duration buckets, rather than its advice',
    async (name) => {
      const reader = new TestMetricReader()
      const meterProvider = new MeterProvider({
        readers: [reader],
        views: buildViews({}),
      })
      meterProvider
        .getMeter('test')
        .createHistogram(name, { advice: { explicitBucketBoundaries: [1, 2] } })
        .record(0.1)

      const dataPoints = await collectHistogram(reader, name)
      expect(dataPoints).toHaveLength(1)
      expect(dataPoints[0].value.buckets.boundaries).toEqual(DURATION_BUCKETS)
    },
  )

  it('keeps the XRPC server metrics by default, with a cardinality limit', () => {
    expect(buildViews({})).toContainEqual({
      instrumentName: 'xrpc.server.*',
      aggregationCardinalityLimit: XRPC_SERVER_CARDINALITY_LIMIT,
    })
  })

  it('drops the XRPC server metrics when asked to', async () => {
    const reader = new TestMetricReader()
    const meterProvider = new MeterProvider({
      readers: [reader],
      views: buildViews({ xrpcMetrics: false }),
    })
    meterProvider
      .getMeter('test')
      .createHistogram(METRIC_XRPC_SERVER_TIME_TO_HEADERS)
      .record(0.1)

    expect(
      await collectHistogram(reader, METRIC_XRPC_SERVER_TIME_TO_HEADERS),
    ).toEqual([])
  })

  it('drops the port of the other server address of the http client duration', async () => {
    const reader = new TestMetricReader()
    const meterProvider = new MeterProvider({
      readers: [reader],
      views: buildViews({}),
    })
    const histogram = meterProvider
      .getMeter('test')
      .createHistogram(METRIC_HTTP_CLIENT_REQUEST_DURATION, {
        advice: { explicitBucketBoundaries: [1, 2] },
      })
    histogram.record(0.1, {
      [ATTR_SERVER_ADDRESS]: 'api.bsky.app',
      [ATTR_SERVER_PORT]: 443,
    })
    histogram.record(0.1, {
      [ATTR_SERVER_ADDRESS]: OTHER_SERVER_ADDRESS,
      [ATTR_SERVER_PORT]: 443,
    })
    histogram.record(0.1, {
      [ATTR_SERVER_ADDRESS]: OTHER_SERVER_ADDRESS,
      [ATTR_SERVER_PORT]: 8443,
    })

    const dataPoints = await collectHistogram(
      reader,
      METRIC_HTTP_CLIENT_REQUEST_DURATION,
    )
    expect(dataPoints.map((dp) => [dp.attributes, dp.value.count])).toEqual([
      [{ [ATTR_SERVER_ADDRESS]: 'api.bsky.app', [ATTR_SERVER_PORT]: 443 }, 1],
      [{ [ATTR_SERVER_ADDRESS]: OTHER_SERVER_ADDRESS }, 2],
    ])
  })

  it('limits the cardinality of the xrpc server metrics, keeping their buckets', async () => {
    const reader = new TestMetricReader()
    const meterProvider = new MeterProvider({
      readers: [reader],
      views: buildViews({ xrpcMetrics: true }),
    })
    const histogram = meterProvider
      .getMeter('test')
      .createHistogram(METRIC_XRPC_SERVER_TIME_TO_HEADERS, {
        advice: { explicitBucketBoundaries: [1, 2] },
      })
    for (let i = 0; i < XRPC_SERVER_CARDINALITY_LIMIT + 5; i++) {
      histogram.record(0.1, { i })
    }

    const dataPoints = await collectHistogram(
      reader,
      METRIC_XRPC_SERVER_TIME_TO_HEADERS,
    )
    expect(dataPoints).toHaveLength(XRPC_SERVER_CARDINALITY_LIMIT)
    expect(
      dataPoints.find((dp) => dp.attributes['otel.metric.overflow']),
    ).toMatchObject({ value: { count: 6 } })
    expect(dataPoints[0].value.buckets.boundaries).toEqual([1, 2])
  })
})
