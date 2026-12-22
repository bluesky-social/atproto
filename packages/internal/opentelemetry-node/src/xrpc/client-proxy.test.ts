import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici'
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace'
import { describe, expect, test } from 'vitest'
import { getRequestHeader, setXrpcProxyAttribute } from './client-proxy.js'

const PROXY = 'did:web:api.bsky.chat#bsky_chat'

describe(getRequestHeader, () => {
  test.each([
    {
      note: 'name/value pairs',
      headers: ['accept', '*/*', 'atproto-proxy', PROXY],
    },
    {
      note: 'name/value pairs, whatever the case of the name',
      headers: ['Atproto-Proxy', PROXY],
    },
  ])('reads a header from $note', ({ headers }) => {
    expect(getRequestHeader(headers, 'atproto-proxy')).toBe(PROXY)
  })

  test.each([
    { note: 'no headers', headers: [] },
    { note: 'another header', headers: ['atproto-proxies', PROXY] },
    {
      note: 'a header block (from undici before v6)',
      headers: `atproto-proxy: ${PROXY}\r\n`,
    },
    { note: 'a name without a value', headers: ['atproto-proxy'] },
  ])('reads nothing from $note', ({ headers }) => {
    expect(getRequestHeader(headers, 'atproto-proxy')).toBeUndefined()
  })
})

const it = test
  .extend('origin', { scope: 'file' }, async ({}, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()
    const server = stack.use(createServer((_req, res) => res.end('ok')))
    stack.defer(() => server.closeAllConnections())
    await once(server.listen(0, '127.0.0.1'), 'listening')
    const { port } = server.address() as AddressInfo
    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return `http://127.0.0.1:${port}`
  })
  .extend('spans', { scope: 'file' }, async ({}, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()
    const exporter = new InMemorySpanExporter()
    const tracerProvider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    })
    stack.defer(() => tracerProvider.shutdown())

    // As configured by getDefaultAtprotoInstrumentations(). Constructed
    // enabled: it ignores requests while its config says otherwise, even once
    // enable() was called.
    const undici = new UndiciInstrumentation({
      requestHook: setXrpcProxyAttribute,
    })
    undici.setTracerProvider(tracerProvider)
    stack.defer(() => undici.disable())

    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return exporter
  })

describe(setXrpcProxyAttribute, () => {
  it.for([
    { note: 'that send one', init: { headers: { 'Atproto-Proxy': PROXY } } },
    { note: 'that send none', init: {} },
  ])(
    'sets the atproto-proxy header of the requests $note as their xrpc.proxy',
    async ({ init }, { origin, spans }) => {
      spans.reset()
      await fetch(`${origin}/xrpc/io.example.query`, init).then((r) =>
        r.arrayBuffer(),
      )

      const [span] = spans.getFinishedSpans()
      expect(span.attributes['xrpc.proxy']).toBe(
        'headers' in init ? PROXY : undefined,
      )
    },
  )
})
