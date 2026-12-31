import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { SpanKind, SpanStatusCode, context, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import type { InstrumentationBase } from '@opentelemetry/instrumentation'
import {
  InMemorySpanExporter,
  type ReadableSpan,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace'
import { expect, test } from 'vitest'
import * as lexRpc from '@atproto/lex-rpc'
import { l } from '@atproto/lex-schema'
import * as xrpc from '@atproto/xrpc'
import { LexRpcInstrumentation } from '../src/xrpc/lex-rpc-instrumentation.js'
import { XrpcInstrumentation } from '../src/xrpc/xrpc-instrumentation.js'

const PROXY = 'did:web:appview.test#bsky_appview'

const LEXICONS: ConstructorParameters<typeof xrpc.XrpcClient>[1] = [
  {
    lexicon: 1,
    id: 'io.example.query',
    defs: {
      main: {
        type: 'query',
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['value'],
            properties: { value: { type: 'string' } },
          },
        },
      },
    },
  },
  {
    lexicon: 1,
    id: 'io.example.fail',
    defs: { main: { type: 'query' } },
  },
]

const query = l.query(
  'io.example.query',
  l.params(),
  l.jsonPayload({ value: l.string() }),
)
const failingQuery = l.query(
  'io.example.fail',
  l.params(),
  l.jsonPayload({ value: l.string() }),
)

const it = test
  .extend('origin', { scope: 'file' }, async ({}, { onCleanup }) => {
    const server = createServer((req, res) => {
      res.setHeader('content-type', 'application/json')
      if (req.url?.startsWith('/xrpc/io.example.query')) {
        res.end(JSON.stringify({ value: 'ok' }))
      } else {
        res.statusCode = 400
        res.end(JSON.stringify({ error: 'InvalidRequest', message: 'nope' }))
      }
    })
    await once(server.listen(0, '127.0.0.1'), 'listening')
    onCleanup(() => {
      server.closeAllConnections()
      server.close()
    })
    const { port } = server.address() as AddressInfo
    return `http://127.0.0.1:${port}`
  })
  .extend('instrumentation', { scope: 'file' }, async ({}, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()

    // Makes the span of a call the parent of the requests made for it
    context.setGlobalContextManager(
      new AsyncLocalStorageContextManager().enable(),
    )
    stack.defer(() => context.disable())

    const exporter = new InMemorySpanExporter()
    const tracerProvider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    })
    stack.defer(() => tracerProvider.shutdown())

    const patch = (
      instrumentation: InstrumentationBase,
      moduleExports: object,
    ) => {
      instrumentation.setTracerProvider(tracerProvider)
      const [definition] = instrumentation.getModuleDefinitions()
      if (!definition?.patch || !definition.unpatch) {
        throw new Error(`No module definition`)
      }
      const { unpatch } = definition
      definition.patch(moduleExports)
      stack.defer(() => unpatch(moduleExports))
    }

    patch(new XrpcInstrumentation({ enabled: false }), xrpc)
    // @NOTE The exports of an ES module (namespace) can't be patched in
    // place. Those of the instrumented modules can (see import-in-the-middle).
    const patchedLexRpc = { ...lexRpc }
    patch(new LexRpcInstrumentation({ enabled: false }), patchedLexRpc)

    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return { exporter, lexRpc: patchedLexRpc }
  })
  .extend('spans', ({ instrumentation: { exporter } }) => {
    exporter.reset()
    return {
      /** The single span the test recorded */
      single: (): ReadableSpan => {
        const spans = exporter.getFinishedSpans()
        expect(spans).toHaveLength(1)
        return spans[0]
      },
    }
  })

it('traces the calls of an XrpcClient', async ({ origin, spans }) => {
  const client = new xrpc.XrpcClient(origin, LEXICONS)
  await client.call('io.example.query')

  const span = spans.single()
  expect(span.name).toBe('io.example.query')
  expect(span.kind).toBe(SpanKind.CLIENT)
  expect(span.attributes).toEqual({ 'xrpc.method': 'io.example.query' })
  expect(span.status.code).toBe(SpanStatusCode.UNSET)
})

it('reports the failed calls of an XrpcClient', async ({ origin, spans }) => {
  const client = new xrpc.XrpcClient(origin, LEXICONS)
  await expect(client.call('io.example.fail')).rejects.toThrow()

  const span = spans.single()
  expect(span.status.code).toBe(SpanStatusCode.ERROR)
  expect(span.attributes).toMatchObject({ 'error.type': 'InvalidRequest' })
})

it('traces the calls of @atproto/lex-rpc, once each', async ({
  origin,
  instrumentation: { lexRpc },
  spans,
}) => {
  await lexRpc.xrpc(origin, query, { service: PROXY })

  const span = spans.single()
  expect(span.name).toBe('io.example.query')
  expect(span.kind).toBe(SpanKind.CLIENT)
  expect(span.attributes).toEqual({ 'xrpc.method': 'io.example.query' })
})

it('makes the span of a call the parent of the requests made for it', async ({
  origin,
  instrumentation: { lexRpc },
  spans,
}) => {
  let active: string | undefined
  await lexRpc.xrpc(
    {
      fetchHandler: (path, init) => {
        active = trace.getActiveSpan()?.spanContext().spanId
        return fetch(new URL(path, origin), init)
      },
    },
    query,
  )

  expect(active).toBe(spans.single().spanContext().spanId)
})

it.for([
  { note: 'thrown', safe: false },
  { note: 'returned', safe: true },
])(
  'reports the failed calls of @atproto/lex-rpc ($note)',
  async ({ safe }, { origin, instrumentation: { lexRpc }, spans }) => {
    if (safe) {
      const result = await lexRpc.xrpcSafe(origin, failingQuery)
      expect(result.success).toBe(false)
    } else {
      await expect(lexRpc.xrpc(origin, failingQuery)).rejects.toThrow()
    }

    const span = spans.single()
    expect(span.status.code).toBe(SpanStatusCode.ERROR)
    expect(span.attributes).toEqual({
      'xrpc.method': 'io.example.fail',
      'error.type': 'InvalidRequest',
    })
  },
)
