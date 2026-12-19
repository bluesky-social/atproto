import { once } from 'node:events'
import type * as Http from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { Readable, pipeline } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  type Attributes,
  SpanKind,
  SpanStatusCode,
  type Tracer,
  context,
} from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { RPCType, getRPCMetadata } from '@opentelemetry/core'
import type { InstrumentationBase } from '@opentelemetry/instrumentation'
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http'
import {
  type HistogramMetricData,
  MeterProvider,
  MetricReader,
  type SumMetricData,
} from '@opentelemetry/sdk-metrics'
import {
  InMemorySpanExporter,
  type ReadableSpan,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace'
import { expect, test, vi } from 'vitest'
import * as xrpcServer from '@atproto/xrpc-server'
import {
  METRIC_XRPC_SERVER_RESPONSE_ABORTED,
  METRIC_XRPC_SERVER_TIME_TO_HEADERS,
} from '../src/conventions.js'
import { setGenericXrpcRoute } from '../src/xrpc/routes.js'
import { XrpcServerInstrumentation } from '../src/xrpc/xrpc-server-instrumentation.js'

const http: typeof Http = createRequire(import.meta.url)('node:http')

type Nsid = `${string}.${string}.${string}`

const query = (id: Nsid, encoding?: string) => ({
  lexicon: 1 as const,
  id,
  defs: {
    main: {
      type: 'query' as const,
      ...(encoding && { output: { encoding } }),
    },
  },
})
const procedure = (id: Nsid, encoding: string) => ({
  lexicon: 1 as const,
  id,
  defs: {
    main: {
      type: 'procedure' as const,
      input: {
        encoding,
        ...(encoding === 'application/json' && {
          schema: { type: 'object' as const, properties: {} },
        }),
      },
    },
  },
})

const LEXICONS: Parameters<typeof xrpcServer.createServer>[0] = [
  query('io.example.json', 'application/json'),
  query('io.example.traced', 'application/json'),
  query('io.example.auth', 'application/json'),
  query('io.example.limited', 'application/json'),
  {
    lexicon: 1,
    id: 'io.example.params',
    defs: {
      main: {
        type: 'query',
        parameters: {
          type: 'params',
          required: ['q'],
          properties: { q: { type: 'string' } },
        },
        output: { encoding: 'application/json' },
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.badOutput',
    defs: {
      main: {
        type: 'query',
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['ok'],
            properties: { ok: { type: 'boolean' } },
          },
        },
      },
    },
  },
  query('io.example.empty'),
  query('io.example.moved'),
  query('io.example.stream', 'application/octet-stream'),
  query('io.example.fail', 'application/json'),
  query('io.example.invalid', 'application/json'),
  procedure('io.example.procedure', 'application/json'),
  procedure('io.example.upload', '*/*'),
  query('io.example.slow', 'application/json'),
  query('io.example.trickle', 'application/octet-stream'),
  query('io.example.broken', 'application/octet-stream'),
]

class TestMetricReader extends MetricReader {
  protected async onForceFlush() {}
  protected async onShutdown() {}
}

/**
 * Patches a module with an instrumentation's definition for it, and returns
 * the undo.
 *
 * @note Patching directly rather than through enable(): vitest imports modules
 * by their resolved file URL, which the module hooks enable() registers don't
 * see.
 */
function patchModule(
  instrumentation: InstrumentationBase,
  name: string,
  moduleExports: object,
) {
  const definition = instrumentation
    .getModuleDefinitions()
    .find((m) => m.name === name)
  if (!definition?.patch || !definition.unpatch) {
    throw new Error(`No "${name}" module definition`)
  }
  const { unpatch } = definition
  definition.patch(moduleExports)
  return () => unpatch(moduleExports)
}

async function listen(server: Http.Server): Promise<string> {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const { port } = server.address() as AddressInfo
  return `http://127.0.0.1:${port}`
}

type Recorded = { attributes: Attributes; count: number; sum: number }

async function collect(reader: MetricReader) {
  const { resourceMetrics } = await reader.collect()
  const metrics = resourceMetrics.scopeMetrics.flatMap((s) => s.metrics)
  const histogram = (name: string): Recorded[] =>
    (
      (
        metrics.find((m) => m.descriptor.name === name) as
          HistogramMetricData | undefined
      )?.dataPoints ?? []
    ).map((dp) => ({
      attributes: dp.attributes,
      count: dp.value.count,
      // Always set: the values recorded are never negative
      sum: dp.value.sum ?? NaN,
    }))
  return {
    httpRoutes: histogram('http.server.request.duration').map((r) => [
      r.attributes['http.request.method'],
      r.attributes['http.route'],
      r.count,
    ]),
    timeToHeaders: histogram(METRIC_XRPC_SERVER_TIME_TO_HEADERS),
    aborted: (
      (
        metrics.find(
          (m) => m.descriptor.name === METRIC_XRPC_SERVER_RESPONSE_ABORTED,
        ) as SumMetricData | undefined
      )?.dataPoints ?? []
    ).map((dp) => ({ attributes: dp.attributes, value: dp.value })),
  }
}

const it = test
  .extend('instrumentations', { scope: 'file' }, async ({}, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()

    // Carries the request's RPC metadata across its handling
    context.setGlobalContextManager(
      new AsyncLocalStorageContextManager().enable(),
    )
    stack.defer(() => context.disable())

    const spanExporter = new InMemorySpanExporter()
    const tracerProvider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter: spanExporter })],
    })
    stack.defer(() => tracerProvider.shutdown())

    // As configured by getDefaultAtprotoInstrumentations()
    const httpInstrumentation = new HttpInstrumentation({
      enabled: false,
      responseHook: setGenericXrpcRoute,
    })
    httpInstrumentation.setTracerProvider(tracerProvider)
    stack.defer(patchModule(httpInstrumentation, 'http', http))

    const xrpcInstrumentation = new XrpcServerInstrumentation({
      enabled: false,
    })
    xrpcInstrumentation.setTracerProvider(tracerProvider)
    // Subscribes to the start of HTTP requests, and to the channels of
    // xrpc-server
    xrpcInstrumentation.enable()
    stack.defer(() => xrpcInstrumentation.disable())

    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return {
      httpInstrumentation,
      xrpcInstrumentation,
      spanExporter,
      tracer: tracerProvider.getTracer('test'),
    }
  })
  .extend(
    'origin',
    { scope: 'file' },
    async ({ instrumentations: { tracer } }, { onCleanup }) => {
      await using stack = new AsyncDisposableStack()
      const server = createXrpcServer(tracer)
      const httpServer = stack.use(
        http.createServer((req, res) => {
          // Like the PDS's CORS middleware, which answers preflights itself...
          if (req.method === 'OPTIONS') {
            // ...where the express instrumentation can leave "/" as their route
            const rpcMetadata = getRPCMetadata(context.active())
            if (rpcMetadata?.type === RPCType.HTTP) rpcMetadata.route = '/'
            res.writeHead(204).end()
          } else if (req.url?.startsWith('/xrpc/io.example.external')) {
            // An XRPC path the service serves without xrpc-server
            res.end('external')
          } else {
            server.router(req, res)
          }
        }),
      )
      stack.defer(() => httpServer.closeAllConnections())
      const url = await listen(httpServer)
      const cleanup = stack.move()
      onCleanup(() => cleanup.disposeAsync())
      return url
    },
  )
  .extend('spans', ({ instrumentations: { spanExporter } }) => {
    // The test's own spans
    spanExporter.reset()
    return {
      /** Waits for `count` spans to end */
      ended: async (count: number): Promise<ReadableSpan[]> =>
        vi.waitFor(() => {
          const ended = spanExporter.getFinishedSpans()
          expect(ended).toHaveLength(count)
          return ended
        }),
    }
  })
  .extend('metrics', ({ instrumentations }) => {
    // A meter provider of the test's own, so that its data points are its own
    const reader = new TestMetricReader()
    const meterProvider = new MeterProvider({ readers: [reader] })
    instrumentations.httpInstrumentation.setMeterProvider(meterProvider)
    instrumentations.xrpcInstrumentation.setMeterProvider(meterProvider)
    return {
      collect: () => collect(reader),
      /** Waits for the "close" of `count` responses to be recorded */
      recorded: async (count = 1) =>
        vi.waitFor(async () => {
          const recorded = await collect(reader)
          const total = recorded.timeToHeaders.reduce((n, r) => n + r.count, 0)
          expect(total).toBe(count)
          return recorded
        }),
    }
  })

function createXrpcServer(tracer: Tracer) {
  const server = xrpcServer.createServer(LEXICONS, {
    // Stands for the PDS's catchall, which proxies requests
    catchall: async (req, res) => {
      if (req.url.includes('redirect')) return res.redirect(302, '/elsewhere')
      if (req.url.includes('failed'))
        throw new xrpcServer.UpstreamFailureError()
      for await (const _ of req);
      res.writeHead(200)
      // Like a response from an upstream service that fails midway: the
      // failure destroys the response (as undici's stream() does).
      if (req.url.includes('broken')) pipeline(brokenStream(), res, () => {})
      else res.end('proxied')
    },
    rateLimits: {
      creator: (opts) => new xrpcServer.MemoryRateLimiter(opts),
      global: [{ name: 'global', durationMs: 60e3, points: 10e3 }],
    },
  })

  const json = () => ({
    encoding: 'application/json',
    body: { ok: true },
  })
  const octets = (body: Readable) => ({
    encoding: 'application/octet-stream',
    body,
  })

  server.method('io.example.json', json)
  server.method('io.example.traced', () => {
    tracer.startSpan('in handler').end()
    return json()
  })
  server.method('io.example.auth', {
    auth: () => {
      throw new xrpcServer.AuthRequiredError()
    },
    handler: json,
  })
  server.method('io.example.limited', {
    rateLimit: { durationMs: 60e3, points: 1 },
    handler: json,
  })
  server.method('io.example.params', json)
  server.method('io.example.badOutput', () => ({
    encoding: 'application/json',
    body: {},
  }))
  server.method('io.example.empty', () => undefined)
  server.method('io.example.moved', () => ({
    status: 302,
    location: '/elsewhere',
  }))
  server.method('io.example.stream', () =>
    octets(Readable.from([Buffer.from('a')])),
  )
  server.method('io.example.fail', () => {
    throw new Error('failed')
  })
  server.method('io.example.invalid', () => {
    throw new xrpcServer.InvalidRequestError('invalid')
  })
  server.method('io.example.procedure', () => undefined)
  server.method('io.example.upload', async ({ input }) => {
    for await (const _ of (input as { body: Readable }).body);
  })
  server.method('io.example.slow', async ({ signal }) => {
    await sleep(500, undefined, { signal })
    return json()
  })
  server.method('io.example.trickle', () =>
    octets(
      new Readable({
        read() {
          if (!this.readableLength) this.push('a')
        },
      }),
    ),
  )
  server.method('io.example.broken', () => octets(brokenStream()))
  return server
}

/** A stream that fails after its first chunk */
function brokenStream(): Readable {
  const body = new Readable({ read() {} })
  body.push('a')
  setTimeout(() => body.destroy(new Error('upstream failed')), 50)
  return body
}

it.for([
  {
    note: 'a query',
    nsid: 'io.example.json',
    attributes: { input: 'none', output: 'buffered' },
  },
  {
    note: 'a query with no output',
    nsid: 'io.example.empty',
    attributes: { input: 'none', output: 'empty' },
  },
  {
    note: 'a streamed output',
    nsid: 'io.example.stream',
    attributes: { input: 'none', output: 'stream' },
  },
  {
    note: 'a redirect',
    nsid: 'io.example.moved',
    init: { redirect: 'manual' as const },
    attributes: { input: 'none', output: 'redirect' },
  },
  {
    note: 'a procedure',
    nsid: 'io.example.procedure',
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    },
    attributes: { input: 'buffered', output: 'empty' },
  },
  {
    note: 'a streamed input',
    nsid: 'io.example.upload',
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: 'bytes',
    },
    attributes: { input: 'stream', output: 'empty' },
  },
])(
  'records $note served by a method',
  async ({ nsid, init, attributes }, { origin, metrics }) => {
    const res = await fetch(`${origin}/xrpc/${nsid}`, init)
    await res.arrayBuffer()

    const { timeToHeaders, aborted } = await metrics.recorded()
    expect(timeToHeaders).toEqual([
      {
        attributes: prefixed(attributes),
        count: 1,
        sum: expect.any(Number),
      },
    ])
    expect(aborted).toEqual([])
  },
)

it.for([
  {
    note: 'invalid parameters',
    path: '/xrpc/io.example.params',
    status: 400,
    phase: 'params',
  },
  {
    note: 'a failed authentication',
    path: '/xrpc/io.example.auth',
    status: 401,
    phase: 'auth',
  },
  {
    note: 'an invalid input',
    path: '/xrpc/io.example.procedure',
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    },
    status: 400,
    phase: 'input',
  },
  {
    note: 'a handler failure',
    path: '/xrpc/io.example.fail',
    status: 500,
    phase: 'handler',
  },
  {
    note: 'a request its handler rejects',
    path: '/xrpc/io.example.invalid',
    status: 400,
    phase: 'handler',
  },
  {
    note: 'an invalid output',
    path: '/xrpc/io.example.badOutput',
    status: 500,
    phase: 'response',
  },
  {
    note: 'a malformed NSID',
    path: '/xrpc/io..example',
    status: 400,
    phase: 'routing',
  },
  {
    note: 'a path that is not an NSID',
    path: '/xrpc/a',
    status: 400,
    phase: 'routing',
  },
  {
    note: 'a method called with the wrong HTTP method',
    path: '/xrpc/io.example.json',
    init: { method: 'POST' },
    status: 400,
    phase: 'routing',
  },
  {
    note: 'a catchall failure',
    path: '/xrpc/io.example.failed',
    status: 502,
    phase: 'handler',
  },
])(
  'records the status and the phase of $note',
  async ({ path, init, status, phase }, { origin, metrics }) => {
    const res = await fetch(`${origin}${path}`, init)
    await res.arrayBuffer()
    expect(res.status).toBe(status)

    const { timeToHeaders } = await metrics.recorded()
    expect(timeToHeaders).toMatchObject([
      {
        attributes: {
          'error.type': String(status),
          'xrpc.phase': phase,
        },
      },
    ])
  },
)

it('records the requests the rate limits turn away', async ({
  origin,
  metrics,
}) => {
  for (const status of [200, 429]) {
    const res = await fetch(`${origin}/xrpc/io.example.limited`)
    await res.arrayBuffer()
    expect(res.status).toBe(status)
  }

  const { timeToHeaders } = await metrics.recorded(2)
  expect(timeToHeaders).toMatchObject([
    { attributes: prefixed({ input: 'none', output: 'buffered' }) },
    {
      attributes: {
        'error.type': '429',
        'xrpc.phase': 'rate_limit',
        'xrpc.output': 'error',
      },
    },
  ])
})

it('records the requests the catchall serves, with neither input nor output', async ({
  origin,
  metrics,
}) => {
  const res = await fetch(`${origin}/xrpc/io.example.proxied`, {
    method: 'POST',
    body: 'bytes',
  })
  await res.arrayBuffer()

  const { timeToHeaders } = await metrics.recorded()
  expect(timeToHeaders).toEqual([
    { attributes: {}, count: 1, sum: expect.any(Number) },
  ])
})

it('ignores the requests to XRPC paths that xrpc-server does not handle', async ({
  origin,
  metrics,
}) => {
  await fetch(`${origin}/xrpc/io.example.external`).then((r) => r.arrayBuffer())
  // Then a request that is recorded, to know the other's close has run
  await fetch(`${origin}/xrpc/io.example.empty`).then((r) => r.arrayBuffer())

  const { timeToHeaders } = await metrics.recorded()
  expect(timeToHeaders).toMatchObject([
    { attributes: { 'xrpc.output': 'empty' } },
  ])
})

it('records clients aborting before the headers', async ({
  origin,
  metrics,
}) => {
  await expect(
    fetch(`${origin}/xrpc/io.example.slow`, {
      signal: AbortSignal.timeout(100),
    }),
  ).rejects.toThrow()

  const { timeToHeaders, aborted } = await metrics.recorded()
  // Until the response closed, with no output yet
  expect(timeToHeaders).toEqual([
    {
      attributes: prefixed({ input: 'none' }),
      count: 1,
      sum: expect.closeTo(0.1, 1),
    },
  ])
  expect(aborted).toEqual([
    {
      attributes: prefixed({
        'abort.phase': 'before_headers',
        'abort.by': 'client',
      }),
      value: 1,
    },
  ])
})

it('records clients aborting during the body', async ({ origin, metrics }) => {
  const controller = new AbortController()
  const res = await fetch(`${origin}/xrpc/io.example.trickle`, {
    signal: controller.signal,
  })
  const reader = res.body!.getReader()
  await reader.read()
  controller.abort()

  const { aborted } = await metrics.recorded()
  expect(aborted).toEqual([
    {
      attributes: prefixed({
        output: 'stream',
        'abort.phase': 'during_body',
        'abort.by': 'client',
      }),
      value: 1,
    },
  ])
})

it('records the server failing during the body', async ({
  origin,
  metrics,
}) => {
  const res = await fetch(`${origin}/xrpc/io.example.broken`)
  await expect(res.arrayBuffer()).rejects.toThrow()

  const { aborted } = await metrics.recorded()
  expect(aborted).toEqual([
    {
      attributes: prefixed({
        output: 'stream',
        'abort.phase': 'during_body',
        'abort.by': 'server',
      }),
      value: 1,
    },
  ])
})

it('records the catchall failing during the body', async ({
  origin,
  metrics,
}) => {
  const res = await fetch(`${origin}/xrpc/io.example.brokenProxy`)
  await expect(res.arrayBuffer()).rejects.toThrow()

  const { aborted } = await metrics.recorded()
  expect(aborted).toEqual([
    {
      attributes: prefixed({
        'abort.phase': 'during_body',
        'abort.by': 'server',
      }),
      value: 1,
    },
  ])
})

it('reports the method a request was routed to as its http.route', async ({
  origin,
  metrics,
}) => {
  for (const [path, method] of [
    ['/xrpc/io.example.json', 'GET'],
    // The same method, the authority of its NSID being case-insensitive
    ['/xrpc/IO.Example.json', 'GET'],
    // Served by the catchall
    ['/xrpc/io.example.proxied', 'GET'],
    ['/xrpc/io.example.json', 'OPTIONS'],
    ['/xrpc/_health', 'GET'],
  ]) {
    await fetch(`${origin}${path}`, { method }).then((r) => r.arrayBuffer())
  }

  const { httpRoutes } = await vi.waitFor(async () => {
    const recorded = await metrics.collect()
    const total = recorded.httpRoutes.reduce((n, [, , c]) => n + Number(c), 0)
    expect(total).toBe(5)
    return recorded
  })
  expect(httpRoutes.sort()).toEqual([
    ['GET', '/xrpc/:nsid', 1],
    ['GET', '/xrpc/_health', 1],
    ['GET', '/xrpc/io.example.json', 2],
    ['OPTIONS', '/xrpc/:nsid', 1],
  ])
})

it('sets the XRPC attributes on the spans of the requests xrpc-server serves', async ({
  origin,
  spans,
}) => {
  for (const [path, init] of [
    // The method as registered, the authority of its NSID being
    // case-insensitive
    ['/xrpc/IO.Example.empty', {}],
    // Served by the catchall
    ['/xrpc/io.example.proxied', {}],
    ['/xrpc/io.example.invalid', {}],
    // Served by neither
    ['/xrpc/io.example.json', { method: 'OPTIONS' }],
  ] as const) {
    await fetch(`${origin}${path}`, init).then((r) => r.arrayBuffer())
  }

  // The server spans, and those of the steps of the requests xrpc-server
  // serves
  const ended = await spans.ended(12)
  const pick = (attributes: Attributes) =>
    Object.fromEntries(
      Object.entries(attributes).filter(
        ([k]) => k.startsWith('xrpc.') || k === 'http.route',
      ),
    )
  expect(
    ended
      .filter((s) => s.kind === SpanKind.SERVER)
      .map((s) => [s.name, pick(s.attributes)])
      .sort(),
  ).toEqual([
    [
      'GET /xrpc/:nsid',
      { 'http.route': '/xrpc/:nsid', 'xrpc.method': 'io.example.proxied' },
    ],
    [
      'GET /xrpc/io.example.empty',
      {
        'http.route': '/xrpc/io.example.empty',
        'xrpc.method': 'io.example.empty',
      },
    ],
    [
      'GET /xrpc/io.example.invalid',
      {
        'http.route': '/xrpc/io.example.invalid',
        'xrpc.method': 'io.example.invalid',
        'xrpc.phase': 'handler',
      },
    ],
    ['OPTIONS /xrpc/:nsid', { 'http.route': '/xrpc/:nsid' }],
  ])
})

it('records a span for each step of a request, the parent of the spans started meanwhile', async ({
  origin,
  spans,
}) => {
  await fetch(`${origin}/xrpc/io.example.traced`).then((r) => r.arrayBuffer())

  const ended = await spans.ended(5)
  const nameOf = (spanId?: string) =>
    ended.find((s) => s.spanContext().spanId === spanId)?.name
  expect(
    ended.map((s) => [s.name, nameOf(s.parentSpanContext?.spanId)]),
  ).toEqual([
    ['xrpc.input', 'GET /xrpc/io.example.traced'],
    ['xrpc.rate_limit', 'GET /xrpc/io.example.traced'],
    ['in handler', 'xrpc.handler'],
    ['xrpc.handler', 'GET /xrpc/io.example.traced'],
    ['GET /xrpc/io.example.traced', undefined],
  ])
})

it.for([
  {
    note: 'a server error, as an error',
    nsid: 'io.example.fail',
    errorType: '500',
    status: SpanStatusCode.ERROR,
  },
  {
    note: 'a client error, apart from server errors',
    nsid: 'io.example.invalid',
    errorType: '400',
    status: SpanStatusCode.UNSET,
  },
])(
  'records the step that failed with $note',
  async ({ nsid, errorType, status }, { origin, spans }) => {
    await fetch(`${origin}/xrpc/${nsid}`).then((r) => r.arrayBuffer())

    const ended = await spans.ended(4)
    const handler = ended.find((s) => s.name === 'xrpc.handler')
    expect(handler?.attributes).toEqual({ 'error.type': errorType })
    expect(handler?.status.code).toBe(status)
  },
)

it('ignores CORS preflights', async ({ origin, metrics }) => {
  await fetch(`${origin}/xrpc/io.example.json`, { method: 'OPTIONS' })
  // Then a request that is recorded, to know the preflight's close has run
  await fetch(`${origin}/xrpc/io.example.empty`).then((r) => r.arrayBuffer())

  const { timeToHeaders } = await metrics.recorded()
  expect(timeToHeaders).toMatchObject([
    { attributes: { 'xrpc.output': 'empty' } },
  ])
})

/** Prefixes attribute keys with "xrpc." */
function prefixed(attributes: Record<string, string | boolean>): Attributes {
  return Object.fromEntries(
    Object.entries(attributes).map(([k, v]) => [`xrpc.${k}`, v]),
  )
}
