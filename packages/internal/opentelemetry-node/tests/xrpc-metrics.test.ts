import { once } from 'node:events'
import type * as Http from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { type Attributes, context, diag } from '@opentelemetry/api'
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
  METRIC_XRPC_SERVER_SELF_TIME,
  METRIC_XRPC_SERVER_TIME_TO_HEADERS,
} from '../src/conventions.js'
import { XrpcInstrumentation } from '../src/xrpc/instrumentation.js'
import { markXrpcForwarded } from '../src/xrpc/request-state.js'
import { subscribeUndiciUpstreamCalls } from '../src/xrpc/undici.js'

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
  query('io.example.stream', 'application/octet-stream'),
  query('io.example.fail', 'application/json'),
  query('io.example.invalid', 'application/json'),
  procedure('io.example.procedure', 'application/json'),
  procedure('io.example.upload', '*/*'),
  query('io.example.upstream', 'application/json'),
  query('io.example.httpUpstream', 'application/json'),
  query('io.example.forward', 'application/json'),
  query('io.example.slow', 'application/json'),
  query('io.example.trickle', 'application/octet-stream'),
  query('io.example.broken', 'application/octet-stream'),
  query('io.example.lateUpstream', 'application/octet-stream'),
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
    selfTime: histogram(METRIC_XRPC_SERVER_SELF_TIME),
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
      xrpcMetrics: { serviceDids: [APPVIEW_DID] },
    })
    stack.defer(patchModule(instrumentation, 'http', http))
    stack.defer(
      patchModule(instrumentation, '@atproto/xrpc-server', xrpcServer),
    )
    // What enable() subscribes to
    stack.defer(subscribeUndiciUpstreamCalls(diag))

    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return instrumentation
  })
  .extend('upstreamUrl', { scope: 'file' }, async ({}, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()
    // Responds after the number of milliseconds in the path
    const server = stack.use(
      http.createServer((req, res) => {
        const delay = Number(req.url?.slice(1))
        setTimeout(() => res.end('ok'), delay)
      }),
    )
    stack.defer(() => server.closeAllConnections())
    const url = await listen(server)
    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return url
  })
  .extend(
    'origin',
    { scope: 'file' },
    async ({ instrumentation: _, upstreamUrl }, { onCleanup }) => {
      await using stack = new AsyncDisposableStack()
      const server = createXrpcServer(upstreamUrl)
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

function createXrpcServer(upstreamUrl: string) {
  const server = xrpcServer.createServer(LEXICONS, {
    catchall: async (req, res) => {
      if (req.url.includes('redirect')) return res.redirect(302, '/elsewhere')
      for await (const _ of req);
      res.json({ proxied: true })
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
  server.method('io.example.upstream', async () => {
    // Overlapping calls count once, and local work after them counts as self
    await Promise.all([
      fetch(`${upstreamUrl}/200`).then((r) => r.text()),
      fetch(`${upstreamUrl}/150`).then((r) => r.text()),
    ])
    await sleep(100)
    return json()
  })
  server.method('io.example.httpUpstream', async () => {
    await new Promise<void>((resolve, reject) => {
      http
        .get(`${upstreamUrl}/200`, (res) => res.resume().on('end', resolve))
        .on('error', reject)
    })
    return json()
  })
  server.method('io.example.forward', async ({ req }) => {
    markXrpcForwarded(req)
    await fetch(`${upstreamUrl}/200`).then((r) => r.text())
    return json()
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
  server.method('io.example.broken', () => {
    const body = new Readable({ read() {} })
    body.push('a')
    setTimeout(() => body.destroy(new Error('upstream failed')), 50)
    return octets(body)
  })
  server.method('io.example.lateUpstream', () =>
    octets(
      Readable.from(
        (async function* () {
          yield Buffer.from('headers are sent with this first chunk')
          await fetch(`${upstreamUrl}/200`).then((r) => r.text())
          yield Buffer.from('done')
        })(),
      ),
    ),
  )

  return server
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

    const { timeToHeaders, selfTime, aborted } = await metrics.recorded()
    const { 'error.type': errorType, ...selfAttributes } = attributes
    expect(timeToHeaders).toEqual([
      {
        attributes: prefixed({ mode: 'local', ...selfAttributes }, errorType),
        count: 1,
        sum: expect.any(Number),
      },
    ])
    expect(selfTime).toMatchObject([
      { attributes: prefixed({ mode: 'local', ...selfAttributes }), count: 1 },
    ])
    expect(aborted).toEqual([])
  },
)

it.for([
  { note: 'an allowlisted service', proxy: APPVIEW_PROXY, service: 'appview' },
  {
    note: 'an unknown service id',
    proxy: `${APPVIEW_DID}#made_up`,
    service: 'other',
  },
  {
    note: 'a third-party service',
    proxy: 'did:web:feeds.example.com#bsky_fg',
    service: 'other',
  },
  { note: 'a malformed proxy header', proxy: APPVIEW_DID, service: 'other' },
])(
  'records requests served by the catchall as proxy, to $note',
  async ({ proxy, service }, { origin, metrics }) => {
    const res = await fetch(`${origin}/xrpc/io.example.proxied`, {
      headers: { 'atproto-proxy': proxy },
    })
    await res.arrayBuffer()

    const { timeToHeaders } = await metrics.recorded()
    expect(timeToHeaders).toMatchObject([
      {
        attributes: prefixed({
          mode: 'proxy',
          service,
          input: 'none',
          output: 'stream',
        }),
      },
    ])
  },
)

it('records requests served by the catchall without a proxy header as local', async ({
  origin,
  metrics,
}) => {
  // e.g. a client making up a method
  const res = await fetch(`${origin}/xrpc/io.example.proxied`)
  await res.arrayBuffer()

  const { timeToHeaders } = await metrics.recorded()
  // Neither a service nor the catchall's input and output
  expect(timeToHeaders).toEqual([
    {
      attributes: prefixed({ mode: 'local' }),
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
        mode: 'proxy',
        service: 'appview',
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
    { attributes: { 'xrpc.mode': 'proxy', 'xrpc.output': 'redirect' } },
  ])
})

it('records forwarded requests, with the service they target', async ({
  origin,
  metrics,
}) => {
  const res = await fetch(`${origin}/xrpc/io.example.forward`, {
    headers: { 'atproto-proxy': APPVIEW_PROXY },
  })
  await res.arrayBuffer()

  const { timeToHeaders } = await metrics.recorded()
  expect(timeToHeaders).toMatchObject([
    {
      attributes: prefixed({
        mode: 'forward',
        service: 'appview',
        input: 'none',
        output: 'buffered',
      }),
    },
  ])
})

it('records the time waiting for upstream calls (through undici) apart', async ({
  origin,
  metrics,
}) => {
  const res = await fetch(`${origin}/xrpc/io.example.upstream`, {
    // Not reported outside of proxy and forward modes
    headers: { 'atproto-proxy': APPVIEW_PROXY },
  })
  await res.arrayBuffer()

  const { timeToHeaders, selfTime } = await metrics.recorded()
  const attributes = prefixed({
    mode: 'local_upstream',
    input: 'none',
    output: 'buffered',
  })
  expect(timeToHeaders).toMatchObject([{ attributes }])
  expect(selfTime).toMatchObject([{ attributes }])
  // 200ms waiting for two overlapping calls, then 100ms of local work
  expect(timeToHeaders[0].sum).toBeGreaterThanOrEqual(0.3)
  expect(selfTime[0].sum).toBeGreaterThanOrEqual(0.1)
  expect(selfTime[0].sum).toBeLessThan(0.2)
})

it('records the time waiting for upstream calls (through node:http) apart', async ({
  origin,
  metrics,
}) => {
  const res = await fetch(`${origin}/xrpc/io.example.httpUpstream`)
  await res.arrayBuffer()

  const { timeToHeaders, selfTime } = await metrics.recorded()
  expect(timeToHeaders).toMatchObject([
    { attributes: { 'xrpc.mode': 'local_upstream' } },
  ])
  expect(timeToHeaders[0].sum).toBeGreaterThanOrEqual(0.2)
  expect(selfTime[0].sum).toBeLessThan(0.1)
})

it('ignores upstream calls made after the headers', async ({
  origin,
  metrics,
}) => {
  const res = await fetch(`${origin}/xrpc/io.example.lateUpstream`)
  await res.arrayBuffer()

  const { timeToHeaders, selfTime } = await metrics.recorded()
  expect(timeToHeaders).toMatchObject([
    { attributes: { 'xrpc.mode': 'local', 'xrpc.output': 'stream' } },
  ])
  expect(selfTime[0].sum).toBe(timeToHeaders[0].sum)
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
      attributes: prefixed({ mode: 'local', input: 'none' }),
      count: 1,
      sum: expect.closeTo(0.1, 1),
    },
  ])
  expect(aborted).toEqual([
    {
      attributes: prefixed({
        mode: 'local',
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
        mode: 'local',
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
        mode: 'local',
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
  attributes: Record<string, string>,
  errorType?: string,
): Attributes {
  return {
    ...Object.fromEntries(
      Object.entries(attributes).map(([k, v]) => [`xrpc.${k}`, v]),
    ),
    ...(errorType && { 'error.type': errorType }),
  }
}
