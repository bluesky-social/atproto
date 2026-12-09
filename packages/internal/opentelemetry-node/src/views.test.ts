import {
  type HistogramMetricData,
  MeterProvider,
  MetricReader,
} from '@opentelemetry/sdk-metrics'
import { describe, expect, it, test } from 'vitest'
import {
  ATTR_SERVER_ADDRESS,
  ATTR_SERVER_PORT,
  METRIC_HTTP_CLIENT_REQUEST_DURATION,
  METRIC_XRPC_SERVER_TIME_TO_HEADERS,
} from './conventions.js'
import {
  HTTP_CLIENT_DURATION_BUCKETS,
  OTHER_SERVER_ADDRESS,
  XRPC_SERVER_CARDINALITY_LIMIT,
  buildViews,
  createServerAddressAllowlistProcessor,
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

describe(createServerAddressAllowlistProcessor, () => {
  const processor = createServerAddressAllowlistProcessor([
    '.bsky.app',
    'API.bsky.chat',
    '127.0.0.1',
    ' ',
  ])

  test.each([
    { note: 'subdomain of a suffix entry', address: 'api.pop1.bsky.app' },
    { note: 'exact entry, case-insensitively', address: 'api.BSKY.chat' },
    { note: 'ip address', address: '127.0.0.1' },
  ])('keeps $note', ({ address }) => {
    const attributes = { [ATTR_SERVER_ADDRESS]: address, [ATTR_SERVER_PORT]: 1 }
    expect(processor.process(attributes)).toBe(attributes)
  })

  test.each([
    { note: 'unknown host', address: 'pds.example.com' },
    { note: 'suffix entry itself', address: 'bsky.app' },
    { note: 'lookalike suffix', address: 'evilbsky.app' },
    { note: 'subdomain of an exact entry', address: 'x.api.bsky.chat' },
  ])('replaces $note, dropping its port', ({ address }) => {
    expect(
      processor.process({
        [ATTR_SERVER_ADDRESS]: address,
        [ATTR_SERVER_PORT]: 8080,
        'http.request.method': 'GET',
      }),
    ).toEqual({
      [ATTR_SERVER_ADDRESS]: OTHER_SERVER_ADDRESS,
      'http.request.method': 'GET',
    })
  })
})

describe(buildViews, () => {
  it('keeps the XRPC server metrics by default, with a cardinality limit', () => {
    expect(buildViews({})).toEqual([
      {
        instrumentName: 'xrpc.server.*',
        aggregationCardinalityLimit: XRPC_SERVER_CARDINALITY_LIMIT,
      },
    ])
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

  it('allowlists and re-buckets the http client duration', async () => {
    const reader = new TestMetricReader()
    const meterProvider = new MeterProvider({
      readers: [reader],
      views: buildViews({ httpClientAddressAllowlist: ['.bsky.app'] }),
    })
    const histogram = meterProvider
      .getMeter('test')
      .createHistogram(METRIC_HTTP_CLIENT_REQUEST_DURATION)
    histogram.record(0.1, { [ATTR_SERVER_ADDRESS]: 'api.bsky.app' })
    histogram.record(0.1, { [ATTR_SERVER_ADDRESS]: 'a.example.com' })
    histogram.record(0.1, { [ATTR_SERVER_ADDRESS]: 'b.example.com' })

    const dataPoints = await collectHistogram(
      reader,
      METRIC_HTTP_CLIENT_REQUEST_DURATION,
    )
    expect(
      dataPoints.map((dp) => [
        dp.attributes[ATTR_SERVER_ADDRESS],
        dp.value.count,
      ]),
    ).toEqual([
      ['api.bsky.app', 1],
      [OTHER_SERVER_ADDRESS, 2],
    ])
    expect(dataPoints[0].value.buckets.boundaries).toEqual(
      HTTP_CLIENT_DURATION_BUCKETS,
    )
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
