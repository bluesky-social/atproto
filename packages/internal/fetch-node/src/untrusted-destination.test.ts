import diagnosticsChannel, { tracingChannel } from 'node:diagnostics_channel'
import { once } from 'node:events'
import { type RequestListener, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it, vi } from 'vitest'
import { createDispatcherFetch } from './dispatch.js'
import {
  UNTRUSTED_DESTINATION_CHANNEL,
  type UntrustedDestinationMessage,
  untrustedDestinationInterceptor,
} from './untrusted-destination.js'

type TraceEvent = [name: string, origin: unknown]

/** Records the events of the dispatches traced as untrusted. */
function recordTraces(): Disposable & {
  events: TraceEvent[]
  /** Whether a traced dispatch is in progress */
  readonly active: boolean
} {
  const channel = tracingChannel<unknown, UntrustedDestinationMessage>(
    UNTRUSTED_DESTINATION_CHANNEL,
  )
  const events: TraceEvent[] = []
  let depth = 0
  const subscribers = {
    start: (m: UntrustedDestinationMessage) => {
      depth++
      events.push(['start', m.origin])
    },
    end: (m: UntrustedDestinationMessage) => {
      depth--
      events.push(['end', m.origin])
    },
    asyncStart: () => {},
    asyncEnd: () => {},
    error: (m: UntrustedDestinationMessage) => {
      events.push(['error', m.origin])
    },
  }
  channel.subscribe(subscribers)
  return {
    events,
    get active() {
      return depth > 0
    },
    [Symbol.dispose]: () => channel.unsubscribe(subscribers),
  }
}

/**
 * Records the url of every request undici creates, and whether it was created
 * during a dispatch traced as untrusted.
 */
function recordCreatedRequests(traces: { readonly active: boolean }) {
  const created: Array<[url: string, untrusted: boolean]> = []
  const onCreate = (message: unknown) => {
    const { request } = message as { request: { origin: string; path: string } }
    created.push([`${request.origin}${request.path}`, traces.active])
  }
  diagnosticsChannel.subscribe('undici:request:create', onCreate)
  return {
    created,
    [Symbol.dispose]: () =>
      diagnosticsChannel.unsubscribe('undici:request:create', onCreate),
  }
}

async function startServer(listener: RequestListener) {
  await using stack = new AsyncDisposableStack()
  const server = stack.use(createServer(listener))
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const { port } = server.address() as AddressInfo
  const resources = stack.move()
  return {
    origin: `http://127.0.0.1:${port}`,
    [Symbol.asyncDispose]: () => resources.disposeAsync(),
  }
}

describe(untrustedDestinationInterceptor, () => {
  it('traces each dispatch', () => {
    using traces = recordTraces()
    const dispatch = vi.fn((_opts: { origin: string }, _handler: unknown) => {
      expect(traces.active).toBe(true)
      return true
    })
    const handler = {}

    const result = untrustedDestinationInterceptor(dispatch)(
      { origin: 'https://example.com' },
      handler,
    )

    expect(result).toBe(true)
    expect(dispatch).toHaveBeenCalledExactlyOnceWith(
      { origin: 'https://example.com' },
      handler,
    )
    expect(traces.events).toEqual([
      ['start', 'https://example.com'],
      ['end', 'https://example.com'],
    ])
  })

  it('traces a dispatch that throws', () => {
    using traces = recordTraces()
    const error = new Error('blocked')

    expect(() =>
      untrustedDestinationInterceptor(() => {
        throw error
      })({ origin: 'https://example.com' }, {}),
    ).toThrow(error)

    expect(traces.events).toEqual([
      ['start', 'https://example.com'],
      ['error', 'https://example.com'],
      ['end', 'https://example.com'],
    ])
  })

  it('dispatches without a subscriber', () => {
    const dispatch = vi.fn(() => false)

    expect(
      untrustedDestinationInterceptor(dispatch)({ origin: 'https://a' }, {}),
    ).toBe(false)
    expect(dispatch).toHaveBeenCalledOnce()
  })
})

describe(createDispatcherFetch, () => {
  it('creates every request it sends, redirect hops included, within a traced dispatch', async () => {
    await using target = await startServer((_req, res) => {
      res.end('final')
    })
    await using entry = await startServer((_req, res) => {
      res.writeHead(302, { location: `${target.origin}/final` })
      res.end()
    })
    using traces = recordTraces()
    using requests = recordCreatedRequests(traces)
    await using dispatcherFetch = createDispatcherFetch({
      checkUrl: () => undefined,
    })

    const response = await dispatcherFetch(`${entry.origin}/start`, {
      redirect: 'follow',
    })

    expect(await response.text()).toBe('final')
    expect(requests.created).toEqual([
      [`${entry.origin}/start`, true],
      [`${target.origin}/final`, true],
    ])
    expect(traces.active).toBe(false)
  })

  it('leaves the requests of other dispatchers out', async () => {
    await using server = await startServer((_req, res) => {
      res.end('ok')
    })
    using traces = recordTraces()
    using requests = recordCreatedRequests(traces)

    const response = await fetch(`${server.origin}/`)

    expect(await response.text()).toBe('ok')
    expect(requests.created).toEqual([[`${server.origin}/`, false]])
  })
})
