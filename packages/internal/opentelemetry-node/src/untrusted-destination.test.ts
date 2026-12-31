import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici'
import {
  type HistogramMetricData,
  MeterProvider,
  MetricReader,
} from '@opentelemetry/sdk-metrics'
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace'
import { describe, expect, test } from 'vitest'
import { createDispatcherFetch } from '@atproto-labs/fetch-node'
import {
  ATTR_SERVER_ADDRESS,
  ATTR_SERVER_PORT,
  METRIC_HTTP_CLIENT_REQUEST_DURATION,
} from './conventions.js'
import {
  OTHER_SERVER_ADDRESS,
  createUntrustedDestinationHooks,
} from './untrusted-destination.js'
import { buildViews } from './views.js'

class TestMetricReader extends MetricReader {
  protected async onForceFlush() {}
  protected async onShutdown() {}
}

const it = test
  .extend('server', { scope: 'file' }, async ({}, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()
    const server = stack.use(createServer((_req, res) => res.end('ok')))
    stack.defer(() => server.closeAllConnections())
    await once(server.listen(0, '127.0.0.1'), 'listening')
    const { port } = server.address() as AddressInfo
    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return { origin: `http://127.0.0.1:${port}`, port }
  })
  .extend('telemetry', async ({}, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()
    const exporter = new InMemorySpanExporter()
    const tracerProvider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    })
    stack.defer(() => tracerProvider.shutdown())
    const reader = new TestMetricReader()
    const meterProvider = new MeterProvider({
      readers: [reader],
      views: buildViews({}),
    })
    stack.defer(() => meterProvider.shutdown())
    const hooks = stack.use(createUntrustedDestinationHooks())

    // As configured by getDefaultAtprotoInstrumentations(). Constructed
    // enabled: it ignores requests while its config says otherwise, even once
    // enable() was called.
    const undici = new UndiciInstrumentation({
      startSpanHook: hooks.startSpanHook,
      requestHook: hooks.requestHook,
    })
    undici.setTracerProvider(tracerProvider)
    undici.setMeterProvider(meterProvider)
    stack.defer(() => undici.disable())

    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return {
      spans: exporter,
      async durationAttributes() {
        const { resourceMetrics } = await reader.collect()
        const metric = resourceMetrics.scopeMetrics
          .flatMap((s) => s.metrics)
          .find(
            (m) => m.descriptor.name === METRIC_HTTP_CLIENT_REQUEST_DURATION,
          ) as HistogramMetricData | undefined
        return metric?.dataPoints.map((dp) => dp.attributes) ?? []
      },
    }
  })

describe(createUntrustedDestinationHooks, () => {
  it('reports the requests sent to an untrusted destination as _OTHER on the client metric only', async ({
    server,
    telemetry,
  }) => {
    await using dispatcherFetch = createDispatcherFetch({
      checkUrl: () => undefined,
    })

    await dispatcherFetch(`${server.origin}/`).then((r) => r.arrayBuffer())

    const [span] = telemetry.spans.getFinishedSpans()
    expect(span.attributes).toMatchObject({
      [ATTR_SERVER_ADDRESS]: '127.0.0.1',
      [ATTR_SERVER_PORT]: server.port,
    })
    const [attributes] = await telemetry.durationAttributes()
    expect(attributes).toMatchObject({
      [ATTR_SERVER_ADDRESS]: OTHER_SERVER_ADDRESS,
    })
    expect(attributes).not.toHaveProperty(ATTR_SERVER_PORT)
  })

  it('leaves the other requests as they are', async ({ server, telemetry }) => {
    await fetch(`${server.origin}/`).then((r) => r.arrayBuffer())

    const [span] = telemetry.spans.getFinishedSpans()
    expect(span.attributes).toMatchObject({
      [ATTR_SERVER_ADDRESS]: '127.0.0.1',
      [ATTR_SERVER_PORT]: server.port,
    })
    expect(await telemetry.durationAttributes()).toEqual([
      expect.objectContaining({
        [ATTR_SERVER_ADDRESS]: '127.0.0.1',
        [ATTR_SERVER_PORT]: server.port,
      }),
    ])
  })
})
