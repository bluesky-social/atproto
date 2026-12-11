import { once } from 'node:events'
import type * as Http from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import {
  INVALID_SPAN_CONTEXT,
  SpanKind,
  context,
  trace,
} from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { RPCType, getRPCMetadata } from '@opentelemetry/core'
import { MeterProvider, MetricReader } from '@opentelemetry/sdk-metrics'
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace'
import { assert, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  ATTR_HTTP_ROUTE,
  ATTR_XRPC_METHOD,
  ATTR_XRPC_PROXIED,
  ATTR_XRPC_PROXY,
} from '../conventions.js'
import { XrpcInstrumentation } from './instrumentation.js'
import {
  PREFLIGHT_XRPC_ROUTE,
  UNKNOWN_XRPC_ROUTE,
  XRPC_CATCHALL_ROUTE,
} from './routes.js'
import { extractUrlXrpcMethodName } from './url.js'

class TestMetricReader extends MetricReader {
  protected async onForceFlush() {}
  protected async onShutdown() {}
}

/** The XRPC methods the (mimicked) xrpc-server registers routes for */
const ROUTED = new Set(['com.example.knownMethod', 'com.example.otherMethod'])

/**
 * Runs the http server instrumentation against a real http server, mimicking
 * express and its instrumentation.
 *
 * @note The instrumentation patches process-wide state ("node:http", OTEL
 * globals), restored when the suite's beforeAll cleans up.
 */
describe('XrpcInstrumentation on an http server', () => {
  const reader = new TestMetricReader()
  const spanExporter = new InMemorySpanExporter()
  const tracerProvider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter: spanExporter })],
  })
  let origin: string

  beforeAll(async () => {
    await using stack = new AsyncDisposableStack()
    trace.setGlobalTracerProvider(tracerProvider)
    stack.defer(async () => {
      await tracerProvider.shutdown()
      trace.disable()
    })
    // Carries rpcMetadata across the request lifecycle
    context.setGlobalContextManager(
      new AsyncLocalStorageContextManager().enable(),
    )
    stack.defer(() => context.disable())

    const instrumentation = new XrpcInstrumentation({
      enabled: false,
      xrpcMetrics: { knownProxies: ['did:web:api.test#bsky_appview'] },
    })
    instrumentation.setMeterProvider(new MeterProvider({ readers: [reader] }))

    // @NOTE Patching "node:http" directly rather than through enable(): the
    // require hook it registers is shared process-wide and caches "node:http"
    // once patched.
    const http: typeof Http = createRequire(import.meta.url)('node:http')
    const { patch, unpatch } =
      instrumentation.getModuleDefinitions().find((m) => m.name === 'http') ??
      {}
    if (!patch || !unpatch) throw new Error('No "http" module definition')
    patch(http)
    stack.defer(() => unpatch(http))

    const server = stack.use(
      http.createServer((req, res) => {
        const url = req.url ?? '/'
        const lxm = extractUrlXrpcMethodName(url)
        // Mimic express, which gives requests a "path" getter, and sets the
        // route it matched: one per method registered by xrpc-server, and the
        // catchall's for the others...
        Object.defineProperty(req, 'path', {
          get: () => url.split('?')[0],
        })
        if (lxm && req.method !== 'OPTIONS') {
          Object.assign(req, {
            route: {
              path: ROUTED.has(lxm) ? `/xrpc/${lxm}` : XRPC_CATCHALL_ROUTE,
            },
          })
        }
        // ...and its instrumentation, which sets the route to whatever layer
        // it entered last.
        const rpcMetadata = getRPCMetadata(context.active())
        if (rpcMetadata?.type === RPCType.HTTP) rpcMetadata.route = '/'
        res.end('ok')
      }),
    )
    await once(server.listen(0), 'listening')
    const { port } = server.address() as AddressInfo
    origin = `http://localhost:${port}`

    const cleanup = stack.move()
    return () => cleanup.disposeAsync()
  })

  beforeAll(async () => {
    for (const path of [
      '/xrpc/com.example.knownMethod',
      '/xrpc/com.example.knownMethod?foo=bar',
      '/xrpc/Com.Example.otherMethod/',
      '/xrpc/com.example.madeUp1',
      '/xrpc/com.example.madeUp2',
      '/some/raw/path',
    ]) {
      await fetch(`${origin}${path}`)
    }
    // A CORS preflight
    await fetch(`${origin}/xrpc/com.example.knownMethod`, { method: 'OPTIONS' })
    // Proxied requests (HEAD, to tell their spans apart)
    for (const proxy of ['did:web:api.test#bsky_appview', 'did:web:x.test#a']) {
      await fetch(`${origin}/xrpc/com.example.knownMethod`, {
        method: 'HEAD',
        headers: { 'atproto-proxy': proxy },
      })
    }
    // Let the "close" listeners run
    await new Promise((resolve) => setTimeout(resolve, 10))
  })

  it('names spans after the requested NSID', () => {
    const spans = spanExporter
      .getFinishedSpans()
      .filter((s) => s.kind === SpanKind.SERVER && s.name.startsWith('GET '))
      .map((s) => [s.name, s.attributes[ATTR_XRPC_METHOD]])
      .sort()
    expect(spans).toEqual([
      // Only XRPC spans get renamed
      ['GET /', undefined],
      ['GET /xrpc/com.example.knownMethod', 'com.example.knownMethod'],
      ['GET /xrpc/com.example.knownMethod', 'com.example.knownMethod'],
      ['GET /xrpc/com.example.madeUp1', 'com.example.madeUp1'],
      ['GET /xrpc/com.example.madeUp2', 'com.example.madeUp2'],
      ['GET /xrpc/com.example.otherMethod', 'com.example.otherMethod'],
    ])
  })

  it('sets the same proxy attributes as the XRPC server metrics', () => {
    const attributes = spanExporter
      .getFinishedSpans()
      .filter((s) => s.kind === SpanKind.SERVER && s.name.startsWith('HEAD '))
      .map((s) => [
        s.attributes[ATTR_XRPC_PROXIED],
        s.attributes[ATTR_XRPC_PROXY],
      ])
      .sort()
    expect(attributes).toEqual([
      [true, 'did:web:api.test#bsky_appview'],
      [true, 'did:web:x.test#a'],
    ])

    const local = spanExporter
      .getFinishedSpans()
      .find((s) => s.name === 'GET /xrpc/com.example.madeUp1')
    expect(local?.attributes).toMatchObject({ [ATTR_XRPC_PROXIED]: false })
  })

  it('reports the method a request was routed to on metrics', async () => {
    const { resourceMetrics } = await reader.collect()
    const routes = resourceMetrics.scopeMetrics
      .flatMap((s) => s.metrics)
      .find((m) => m.descriptor.name === 'http.server.request.duration')
      ?.dataPoints.map((dp) => dp.attributes[ATTR_HTTP_ROUTE])
      .sort()

    expect(routes).toEqual([
      // Non-XRPC requests keep whatever route express set
      '/',
      '/xrpc/com.example.knownMethod',
      '/xrpc/com.example.knownMethod', // HEAD
      '/xrpc/com.example.otherMethod',
      PREFLIGHT_XRPC_ROUTE,
      // The methods served by the catchall
      UNKNOWN_XRPC_ROUTE,
    ])
  })
})

describe('XrpcInstrumentation.setConfig', () => {
  it('keeps calling the configured hooks, once', () => {
    const responseHook = vi.fn()
    const instrumentation = new XrpcInstrumentation({
      enabled: false,
      responseHook,
    })
    // As done to change a single option
    instrumentation.setConfig(instrumentation.getConfig())
    instrumentation.setConfig({ ...instrumentation.getConfig() })

    const hook = instrumentation.getConfig().responseHook
    assert(hook)
    // Composed with the configured hook itself, not with a composed one
    const [kConfiguredHook] = Object.getOwnPropertySymbols(hook)
    expect(Reflect.get(hook, kConfiguredHook)).toBe(responseHook)

    const span = trace.wrapSpanContext(INVALID_SPAN_CONTEXT)
    const response = {} as Http.IncomingMessage
    hook(span, response)
    expect(responseHook).toHaveBeenCalledExactlyOnceWith(span, response)
  })
})
