import { once } from 'node:events'
import type * as Http from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { Readable, pipeline } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { type Attributes, context } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import type { InstrumentationBase } from '@opentelemetry/instrumentation'
import {
  type HistogramMetricData,
  MeterProvider,
  MetricReader,
  type SumMetricData,
} from '@opentelemetry/sdk-metrics'
import { expect, test, vi } from 'vitest'
import * as xrpcServer from '@atproto/xrpc-server'
import {
  METRIC_XRPC_SERVER_RESPONSE_ABORTED,
  METRIC_XRPC_SERVER_TIME_TO_HEADERS,
} from '../src/conventions.js'
import { XrpcInstrumentation } from '../src/xrpc/instrumentation.js'

const APPVIEW_DID = 'did:web:appview.test'
const APPVIEW_PROXY = `${APPVIEW_DID}#bsky_appview`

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
  .extend('instrumentation', { scope: 'file' }, async ({}, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()

    // Carries the request's RPC metadata across its handling
    context.setGlobalContextManager(
      new AsyncLocalStorageContextManager().enable(),
    )
    stack.defer(() => context.disable())

    const instrumentation = new XrpcInstrumentation({
      enabled: false,
      xrpcMetrics: { knownProxies: [APPVIEW_PROXY] },
    })
    stack.defer(patchModule(instrumentation, 'http', http))
    stack.defer(
      patchModule(instrumentation, '@atproto/xrpc-server', xrpcServer),
    )

    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return instrumentation
  })
  .extend(
    'origin',
    { scope: 'file' },
    async ({ instrumentation: _ }, { onCleanup }) => {
      await using stack = new AsyncDisposableStack()
      const server = createXrpcServer()
      const httpServer = stack.use(
        http.createServer((req, res) => {
          // Like the PDS's CORS middleware, which answers preflights itself
          if (req.method === 'OPTIONS') res.writeHead(204).end()
          else server.router(req, res)
        }),
      )
      stack.defer(() => httpServer.closeAllConnections())
      const url = await listen(httpServer)
      const cleanup = stack.move()
      onCleanup(() => cleanup.disposeAsync())
      return url
    },
  )
  .extend('metrics', ({ instrumentation }) => {
    // A meter provider of the test's own, so that its data points are its own
    const reader = new TestMetricReader()
    instrumentation.setMeterProvider(new MeterProvider({ readers: [reader] }))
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

function createXrpcServer() {
  const server = xrpcServer.createServer(LEXICONS, {
    // Stands for the PDS's catchall, which proxies requests
    catchall: async (req, res) => {
      if (req.url.includes('redirect')) return res.redirect(302, '/elsewhere')
      for await (const _ of req);
      res.writeHead(200)
      // Like a response from an upstream service that fails midway: the
      // failure destroys the response (as undici's stream() does), and is not
      // rethrown (xrpc-server doesn't handle the catchall's rejections).
      if (req.url.includes('broken')) pipeline(brokenStream(), res, () => {})
      else res.end('proxied')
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
    note: 'a handler failure',
    nsid: 'io.example.fail',
    attributes: { input: 'none', output: 'error', 'error.type': '500' },
  },
  {
    note: 'an invalid request',
    nsid: 'io.example.invalid',
    attributes: { input: 'none', output: 'error' },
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
  'records $note served locally',
  async ({ nsid, init, attributes }, { origin, metrics }) => {
    const res = await fetch(`${origin}/xrpc/${nsid}`, init)
    await res.arrayBuffer()

    const { timeToHeaders, aborted } = await metrics.recorded()
    const { 'error.type': errorType, ...xrpcAttributes } = attributes
    expect(timeToHeaders).toEqual([
      {
        attributes: prefixed({ proxied: false, ...xrpcAttributes }, errorType),
        count: 1,
        sum: expect.any(Number),
      },
    ])
    expect(aborted).toEqual([])
  },
)

it.for([
  { note: 'a known service', proxy: APPVIEW_PROXY, expected: APPVIEW_PROXY },
  {
    note: 'an unknown service id',
    proxy: `${APPVIEW_DID}#made_up`,
    expected: 'unknown',
  },
  {
    note: 'a service with an unknown DID',
    proxy: 'did:web:feeds.example.com#bsky_appview',
    expected: 'unknown',
  },
  {
    note: 'a malformed proxy header',
    proxy: APPVIEW_DID,
    expected: 'unknown',
  },
])(
  'records requests served by the catchall as proxy, to $note',
  async ({ proxy, expected }, { origin, metrics }) => {
    const res = await fetch(`${origin}/xrpc/io.example.proxied`, {
      headers: { 'atproto-proxy': proxy },
    })
    await res.arrayBuffer()

    const { timeToHeaders } = await metrics.recorded()
    expect(timeToHeaders).toMatchObject([
      {
        attributes: prefixed({
          proxied: true,
          proxy: expected,
          input: 'none',
          output: 'stream',
        }),
      },
    ])
  },
)

it('records requests without a proxy header as local, wherever they are served', async ({
  origin,
  metrics,
}) => {
  const res = await fetch(`${origin}/xrpc/io.example.proxied`)
  await res.arrayBuffer()

  const { timeToHeaders } = await metrics.recorded()
  expect(timeToHeaders).toEqual([
    {
      attributes: prefixed({ proxied: false, input: 'none', output: 'stream' }),
      count: 1,
      sum: expect.any(Number),
    },
  ])
})

it('records requests with a proxy header as proxy, wherever they are served', async ({
  origin,
  metrics,
}) => {
  // e.g. a PDS method that forwards the request itself
  const res = await fetch(`${origin}/xrpc/io.example.json`, {
    headers: { 'atproto-proxy': APPVIEW_PROXY },
  })
  await res.arrayBuffer()

  const { timeToHeaders } = await metrics.recorded()
  expect(timeToHeaders).toEqual([
    {
      attributes: prefixed({
        proxied: true,
        proxy: APPVIEW_PROXY,
        input: 'none',
        output: 'buffered',
      }),
      count: 1,
      sum: expect.any(Number),
    },
  ])
})

it('records the input of proxied procedures as streamed', async ({
  origin,
  metrics,
}) => {
  const res = await fetch(`${origin}/xrpc/io.example.proxied`, {
    method: 'POST',
    headers: { 'atproto-proxy': APPVIEW_PROXY },
    body: 'bytes',
  })
  await res.arrayBuffer()

  const { timeToHeaders } = await metrics.recorded()
  expect(timeToHeaders).toMatchObject([
    {
      attributes: prefixed({
        proxied: true,
        input: 'stream',
        output: 'stream',
      }),
    },
  ])
})

it('records proxied redirects', async ({ origin, metrics }) => {
  const res = await fetch(`${origin}/xrpc/io.example.redirect`, {
    headers: { 'atproto-proxy': APPVIEW_PROXY },
    redirect: 'manual',
  })
  await res.arrayBuffer()
  expect(res.status).toBe(302)

  const { timeToHeaders } = await metrics.recorded()
  expect(timeToHeaders).toMatchObject([
    { attributes: { 'xrpc.proxied': true, 'xrpc.output': 'redirect' } },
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
      attributes: prefixed({ proxied: false, input: 'none' }),
      count: 1,
      sum: expect.closeTo(0.1, 1),
    },
  ])
  expect(aborted).toEqual([
    {
      attributes: prefixed({
        proxied: false,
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
        proxied: false,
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
        proxied: false,
        output: 'stream',
        'abort.phase': 'during_body',
        'abort.by': 'server',
      }),
      value: 1,
    },
  ])
})

it('records upstream services failing during the body of proxied responses', async ({
  origin,
  metrics,
}) => {
  const res = await fetch(`${origin}/xrpc/io.example.brokenProxy`, {
    headers: { 'atproto-proxy': APPVIEW_PROXY },
  })
  await expect(res.arrayBuffer()).rejects.toThrow()

  const { aborted } = await metrics.recorded()
  expect(aborted).toEqual([
    {
      attributes: prefixed({
        proxied: true,
        proxy: APPVIEW_PROXY,
        output: 'stream',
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
  ]) {
    await fetch(`${origin}${path}`, { method }).then((r) => r.arrayBuffer())
  }

  const { httpRoutes } = await vi.waitFor(async () => {
    const recorded = await metrics.collect()
    const total = recorded.httpRoutes.reduce((n, [, c]) => n + Number(c), 0)
    expect(total).toBe(4)
    return recorded
  })
  expect(httpRoutes.sort()).toEqual([
    ['/xrpc/io.example.json', 2],
    ['/xrpc/{preflight}', 1],
    ['/xrpc/{unknown}', 1],
  ])
})

it('ignores CORS preflights', async ({ origin, metrics }) => {
  await fetch(`${origin}/xrpc/io.example.json`, { method: 'OPTIONS' })
  // Then a request that is recorded, to know the preflight's close has run
  await fetch(`${origin}/xrpc/io.example.empty`).then((r) => r.arrayBuffer())

  const { timeToHeaders } = await metrics.recorded()
  expect(timeToHeaders).toMatchObject([
    { attributes: { 'xrpc.output': 'empty' } },
  ])
})

/**
 * Prefixes attribute keys with "xrpc.", adding an "error.type" if given.
 */
function prefixed(
  attributes: Record<string, string | boolean>,
  errorType?: string,
): Attributes {
  return {
    ...Object.fromEntries(
      Object.entries(attributes).map(([k, v]) => [`xrpc.${k}`, v]),
    ),
    ...(errorType && { 'error.type': errorType }),
  }
}
