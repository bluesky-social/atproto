import { tracingChannel } from 'node:diagnostics_channel'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { setImmediate, setTimeout } from 'node:timers/promises'
import { SpanStatusCode, context, diag, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici'
import {
  InMemorySpanExporter,
  type ReadableSpan,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace'
import { describe, expect, test } from 'vitest'
import { subscribeSpans } from './tracing-channel.js'

/** The context object an operation is traced with */
type Operation = { name: string }

let channelCount = 0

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

    // Records the requests made with fetch(), from the diagnostics channels of
    // undici. Constructed enabled: it ignores requests while its config says
    // otherwise, even once enable() was called.
    const undici = new UndiciInstrumentation()
    undici.setTracerProvider(tracerProvider)
    stack.defer(() => undici.disable())

    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return { exporter, tracer: tracerProvider.getTracer('test') }
  })
  .extend('channel', ({ otel: { tracer } }, { onCleanup }) => {
    // A channel of its own per test, as a library would publish
    const channel = tracingChannel<unknown, Operation>(
      `test:operation:${++channelCount}`,
    )
    const unsubscribe = subscribeSpans(
      channel,
      {
        startSpan: ({ name }) => tracer.startSpan(name),
        endSpan: (span, message) => {
          if ('error' in message) span.setStatus({ code: SpanStatusCode.ERROR })
        },
      },
      diag,
    )
    onCleanup(unsubscribe)
    return channel
  })
  .extend('spans', ({ otel: { exporter } }) => {
    exporter.reset()

    const named = (name: string): ReadableSpan => {
      const spans = exporter.getFinishedSpans().filter((s) => s.name === name)
      expect(spans).toHaveLength(1)
      return spans[0]
    }

    return {
      /** The single ended span with that name */
      named,
      /** The name of the parent of the single ended span with that name */
      parentName: (name: string): string | undefined => {
        const { spanId } = named(name).parentSpanContext ?? {}
        return exporter
          .getFinishedSpans()
          .find((s) => s.spanContext().spanId === spanId)?.name
      },
    }
  })

describe(subscribeSpans, () => {
  it('makes the span of an operation the parent of the spans started while it runs', async ({
    channel,
    otel: { tracer },
    spans,
  }) => {
    await channel.tracePromise(
      async () => {
        tracer.startSpan('before await').end()
        await setImmediate()
        tracer.startSpan('after await').end()
        await setTimeout(1)
        tracer.startSpan('after timer').end()
      },
      { name: 'operation' },
    )

    expect(spans.parentName('before await')).toBe('operation')
    expect(spans.parentName('after await')).toBe('operation')
    expect(spans.parentName('after timer')).toBe('operation')
  })

  it('makes the span of an operation the parent of the requests it makes', async ({
    channel,
    origin,
    spans,
  }) => {
    await channel.tracePromise(
      async () => {
        await setImmediate()
        const response = await fetch(origin)
        await response.text()
      },
      { name: 'operation' },
    )

    expect(spans.parentName('GET')).toBe('operation')
  })

  it('restores the context of the caller once the operation returned', async ({
    channel,
    otel: { tracer },
    spans,
  }) => {
    const caller = tracer.startSpan('caller')
    await context.with(trace.setSpan(context.active(), caller), async () => {
      const promise = channel.tracePromise(
        async () => {
          await setImmediate()
        },
        { name: 'operation' },
      )
      expect(trace.getActiveSpan()).toBe(caller)
      await promise
      expect(trace.getActiveSpan()).toBe(caller)
      tracer.startSpan('after operation').end()
    })
    caller.end()

    expect(spans.parentName('operation')).toBe('caller')
    expect(spans.parentName('after operation')).toBe('caller')
  })

  it('keeps the spans of concurrent operations apart', async ({
    channel,
    otel: { tracer },
    spans,
  }) => {
    const run = (name: string, wait: () => Promise<unknown>) =>
      channel.tracePromise(
        async () => {
          await wait()
          tracer.startSpan(`${name}: child`).end()
        },
        { name },
      )

    await Promise.all([
      run('slow', () => setTimeout(5)),
      run('fast', () => setImmediate()),
    ])

    expect(spans.parentName('slow: child')).toBe('slow')
    expect(spans.parentName('fast: child')).toBe('fast')
  })

  it('nests the operations traced while another one runs', async ({
    channel,
    otel: { tracer },
    spans,
  }) => {
    await channel.tracePromise(
      async () => {
        await setImmediate()
        await channel.tracePromise(
          async () => {
            await setImmediate()
            tracer.startSpan('child').end()
          },
          { name: 'inner' },
        )
        tracer.startSpan('after inner').end()
      },
      { name: 'outer' },
    )

    expect(spans.parentName('inner')).toBe('outer')
    expect(spans.parentName('child')).toBe('inner')
    expect(spans.parentName('after inner')).toBe('outer')
  })

  it.for([
    {
      note: 'rejects',
      operation: async () => {
        await setImmediate()
        throw new Error('failed')
      },
    },
    {
      note: 'throws',
      operation: () => {
        throw new Error('failed')
      },
    },
  ])(
    'ends the span of an operation that $note, and restores the context of the caller',
    async ({ operation }, { channel, otel: { tracer }, spans }) => {
      const caller = tracer.startSpan('caller')
      await context.with(trace.setSpan(context.active(), caller), async () => {
        await expect(async () =>
          channel.tracePromise(operation, { name: 'operation' }),
        ).rejects.toThrow('failed')
        expect(trace.getActiveSpan()).toBe(caller)
      })
      caller.end()

      expect(spans.named('operation').status.code).toBe(SpanStatusCode.ERROR)
      expect(spans.parentName('operation')).toBe('caller')
    },
  )

  it('keeps recording the operations that started before it unsubscribes, until they settle', async ({
    otel: { tracer, exporter },
    spans,
  }) => {
    const channel = tracingChannel<unknown, Operation>(
      `test:operation:${++channelCount}`,
    )
    const unsubscribe = subscribeSpans(
      channel,
      { startSpan: ({ name }) => tracer.startSpan(name) },
      diag,
    )

    const caller = tracer.startSpan('caller')
    await context.with(trace.setSpan(context.active(), caller), async () => {
      const promise = channel.tracePromise(
        async () => {
          unsubscribe()
          await setImmediate()
          tracer.startSpan('child').end()
        },
        { name: 'operation' },
      )
      expect(trace.getActiveSpan()).toBe(caller)
      await promise
      expect(trace.getActiveSpan()).toBe(caller)

      await channel.tracePromise(async () => {}, { name: 'later' })
    })
    caller.end()

    expect(spans.parentName('child')).toBe('operation')
    expect(spans.parentName('operation')).toBe('caller')
    expect(exporter.getFinishedSpans().map((s) => s.name)).not.toContain(
      'later',
    )
    expect(channel.hasSubscribers).toBe(false)
  })
})
