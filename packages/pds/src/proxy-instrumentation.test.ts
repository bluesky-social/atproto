import { once } from 'node:events'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { type Attributes, context, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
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
import { expect, test, vi } from 'vitest'
import { createServer } from '@atproto/xrpc-server'
import { AuthScope } from './auth-scope.js'
import type { ProxyConfig } from './config/config.js'
import type { AppContext } from './context.js'
import {
  asPipeThroughBuffer,
  buildProxyAgent,
  pipethrough,
  proxyHandler,
} from './pipethrough.js'
import {
  METRIC_XRPC_PROXY_TIME_TO_HEADERS,
  ProxyInstrumentation,
} from './proxy-instrumentation.js'
import { ProxyLimitExceededError, ProxyLimiter } from './proxy-limiter.js'

const APPVIEW_DID = 'did:web:appview.test'
const APPVIEW_PROXY = `${APPVIEW_DID}#bsky_appview`

const proxyConfig: ProxyConfig = {
  disableSsrfProtection: true,
  useSystemDnsLookup: false,
  allowHTTP2: false,
  headersTimeout: 10e3,
  bodyTimeout: 30e3,
  maxResponseSize: 1024 * 1024,
  maxRetries: 0,
  preferCompressed: false,
}

/** Turns away every request */
class RejectingLimiter extends ProxyLimiter {
  override acquire(): Promise<() => void> {
    return Promise.reject(new ProxyLimitExceededError(1000))
  }
}

class TestMetricReader extends MetricReader {
  protected async onForceFlush() {}
  protected async onShutdown() {}
}

const it = test
  // An upstream service, which answers as the "upstream" query parameter says
  .extend('upstream', { scope: 'file' }, async ({}, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()
    const server = stack.use(http.createServer(answerUpstream))
    stack.defer(() => server.closeAllConnections())
    const origin = await listen(server)

    // A port nothing listens on
    const closed = http.createServer()
    const unreachable = await listen(closed)
    await closed[Symbol.asyncDispose]()

    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return { origin, unreachable }
  })
  .extend('otel', { scope: 'file' }, async ({}, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()

    context.setGlobalContextManager(
      new AsyncLocalStorageContextManager().enable(),
    )
    stack.defer(() => context.disable())

    const exporter = new InMemorySpanExporter()
    const tracerProvider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    })
    stack.defer(() => tracerProvider.shutdown())

    const instrumentation = new ProxyInstrumentation({
      enabled: false,
      knownProxies: [APPVIEW_PROXY],
    })
    instrumentation.enable()
    stack.defer(() => instrumentation.disable())

    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return {
      instrumentation,
      exporter,
      tracer: tracerProvider.getTracer('test'),
    }
  })
  .extend(
    'pds',
    { scope: 'file' },
    async ({ upstream, otel }, { onCleanup }) => {
      await using stack = new AsyncDisposableStack()

      const proxyAgent = stack.adopt(buildProxyAgent(proxyConfig), (agent) =>
        agent.close(),
      )
      const limitedAgent = stack.adopt(
        buildProxyAgent(
          proxyConfig,
          new RejectingLimiter({
            maxRequestsPerSecond: 0,
            maxConcurrentRequests: 0,
            maxQueuedRequests: 0,
            maxQueueMs: 0,
          }),
        ),
        (agent) => agent.close(),
      )
      const bskyAppView = { did: APPVIEW_DID, url: upstream.origin }
      // The parts of the AppContext that pipethrough.ts uses
      const ctx = {
        cfg: {
          bskyAppView,
          modService: { did: 'did:web:mod.test', url: upstream.unreachable },
          reportService: null,
          proxy: proxyConfig,
        },
        proxyAgent,
        appViewProxyAgent: undefined as typeof proxyAgent | undefined,
        authVerifier: {
          authorization: () => async () => ({
            credentials: {
              type: 'access',
              did: 'did:plc:alice',
              scope: AuthScope.Access,
            },
          }),
        },
        serviceAuthJwt: async () => 'jwt',
      }

      const server = createServer(
        [
          {
            lexicon: 1,
            id: 'io.example.handler',
            defs: {
              main: { type: 'query', output: { encoding: 'application/json' } },
            },
          },
          {
            lexicon: 1,
            id: 'io.example.buffered',
            defs: {
              main: { type: 'query', output: { encoding: 'application/json' } },
            },
          },
        ],
        { catchall: proxyHandler(ctx as unknown as AppContext) },
      )
      server.method('io.example.handler', ({ req }) =>
        pipethrough(ctx as unknown as AppContext, req),
      )
      // Like the read-after-write handlers, which read the upstream response,
      // and fall back to answering without it
      server.method('io.example.buffered', async ({ req }) => {
        const upstream = await pipethrough(ctx as unknown as AppContext, req)
        return asPipeThroughBuffer(upstream, proxyConfig.maxResponseSize).catch(
          () => ({ encoding: 'application/json', body: {} }),
        )
      })

      // Each request gets a span, standing for the span of the xrpc-server
      // handler
      const httpServer = stack.use(
        http.createServer((req, res) => {
          const span = otel.tracer.startSpan('request')
          res.once('close', () => span.end())
          context.with(trace.setSpan(context.active(), span), () => {
            server.router(req, res)
          })
        }),
      )
      stack.defer(() => httpServer.closeAllConnections())
      const origin = await listen(httpServer)

      const cleanup = stack.move()
      onCleanup(() => cleanup.disposeAsync())
      return {
        origin,
        /** Makes the requests to the AppView go through a limit that turns them all away */
        limitAppView: () => {
          ctx.appViewProxyAgent = limitedAgent
          return () => {
            ctx.appViewProxyAgent = undefined
          }
        },
      }
    },
  )
  .extend('metrics', ({ otel: { instrumentation, exporter } }) => {
    exporter.reset()

    // A meter provider of the test's own, so that its data points are its own
    const reader = new TestMetricReader()
    instrumentation.setMeterProvider(new MeterProvider({ readers: [reader] }))

    return {
      /** Waits for `count` requests to be recorded */
      recorded: async (count = 1): Promise<Attributes[]> =>
        vi.waitFor(async () => {
          const { resourceMetrics } = await reader.collect()
          const metric = resourceMetrics.scopeMetrics
            .flatMap((s) => s.metrics)
            .find(
              (m) => m.descriptor.name === METRIC_XRPC_PROXY_TIME_TO_HEADERS,
            ) as HistogramMetricData | undefined
          const dataPoints = metric?.dataPoints ?? []
          expect(dataPoints.reduce((n, dp) => n + dp.value.count, 0)).toBe(
            count,
          )
          return dataPoints.map((dp) => dp.attributes)
        }),
    }
  })

function answerUpstream(req: http.IncomingMessage, res: http.ServerResponse) {
  const behavior = new URL(req.url ?? '/', 'http://upstream').searchParams.get(
    'upstream',
  )
  const json = { 'content-type': 'application/json' }
  switch (behavior) {
    case 'rejected':
      res.writeHead(400, json).end('{"error":"InvalidRequest"}')
      break
    case 'error':
      res.writeHead(500, json).end('{"error":"InternalServerError"}')
      break
    case 'broken':
      // Fails after its first chunk
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      res.write('a')
      setTimeout(() => res.destroy(), 20)
      break
    case 'trickle':
      // Never ends
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      res.write('a')
      break
    default:
      res.writeHead(200, json).end('{}')
  }
}

async function listen(server: http.Server): Promise<string> {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const { port } = server.address() as AddressInfo
  return `http://127.0.0.1:${port}`
}

const ROUTES = [
  { route: 'the handler of a method', path: '/xrpc/io.example.handler' },
  { route: 'the catchall', path: '/xrpc/io.example.proxied' },
]

it.for([
  {
    route: 'the handler of a method',
    path: '/xrpc/io.example.handler',
    method: 'io.example.handler',
  },
  {
    route: 'the catchall',
    path: '/xrpc/io.example.proxied',
    method: 'unknown',
  },
])(
  'records the requests proxied from $route',
  async ({ path, method }, { pds, metrics }) => {
    const res = await fetch(`${pds.origin}${path}`)
    await res.arrayBuffer()
    expect(res.status).toBe(200)

    expect(await metrics.recorded()).toEqual([
      {
        'xrpc.method': method,
        'xrpc.proxy': APPVIEW_PROXY,
        'xrpc.proxy.result': 'ok',
      },
    ])
  },
)

it.for(
  ROUTES.flatMap(({ route, path }) =>
    [
      { note: 'a client error', upstream: 'rejected', result: 'rejected' },
      { note: 'a server error', upstream: 'error', result: 'error' },
      {
        note: 'a failure after the headers',
        upstream: 'broken',
        result: 'upstream_aborted',
      },
    ].map((c) => ({ ...c, route, path })),
  ),
)(
  'records $note of the upstream service, from $route',
  async ({ path, upstream, result }, { pds, metrics }) => {
    const res = await fetch(`${pds.origin}${path}?upstream=${upstream}`)
    await res.arrayBuffer().catch(() => {})

    expect(await metrics.recorded()).toMatchObject([
      { 'xrpc.proxy': APPVIEW_PROXY, 'xrpc.proxy.result': result },
    ])
  },
)

it('records the failure of an upstream response that a handler reads, even if it answers', async ({
  pds,
  metrics,
}) => {
  const res = await fetch(
    `${pds.origin}/xrpc/io.example.buffered?upstream=broken`,
  )
  await res.arrayBuffer()
  expect(res.status).toBe(200)

  expect(await metrics.recorded()).toEqual([
    {
      'xrpc.method': 'io.example.buffered',
      'xrpc.proxy': APPVIEW_PROXY,
      'xrpc.proxy.result': 'upstream_aborted',
    },
  ])
})

it('records the upstream services it cannot reach, unknown ones as such', async ({
  pds,
  metrics,
}) => {
  // Proxied to the moderation service
  const res = await fetch(`${pds.origin}/xrpc/tools.ozone.moderation.getRepo`)
  await res.arrayBuffer()
  expect(res.status).toBe(502)

  expect(await metrics.recorded()).toEqual([
    {
      'xrpc.method': 'unknown',
      'xrpc.proxy': 'unknown',
      'xrpc.proxy.result': 'unreachable',
    },
  ])
})

it('records the requests its limit turns away', async ({
  pds,
  metrics,
  onTestFinished,
}) => {
  onTestFinished(pds.limitAppView())

  const res = await fetch(`${pds.origin}/xrpc/io.example.proxied`)
  await res.arrayBuffer()
  expect(res.status).toBe(429)

  expect(await metrics.recorded()).toMatchObject([
    { 'xrpc.proxy.result': 'limited' },
  ])
})

it.for(ROUTES)(
  'records the client disconnecting during the body, from $route',
  async ({ path }, { pds, metrics }) => {
    const controller = new AbortController()
    const res = await fetch(`${pds.origin}${path}?upstream=trickle`, {
      signal: controller.signal,
    })
    await res.body!.getReader().read()
    controller.abort()

    expect(await metrics.recorded()).toMatchObject([
      { 'xrpc.proxy.result': 'client_aborted' },
    ])
  },
)

it('sets the proxy attributes on the span active when the request is sent, while it lasts', async ({
  pds,
  metrics,
  otel: { exporter },
}) => {
  const res = await fetch(
    `${pds.origin}/xrpc/io.example.handler?upstream=rejected`,
  )
  await res.arrayBuffer()
  await metrics.recorded()

  const span = await vi.waitFor(() => {
    const [span] = exporter.getFinishedSpans()
    expect(span).toBeDefined()
    return span
  })
  expect(span.attributes).toEqual({
    'xrpc.proxy': APPVIEW_PROXY,
    'xrpc.proxy.result': 'rejected',
  })
})
