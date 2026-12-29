import { assert, describe, expect, it, vi } from 'vitest'
import { CloseCode } from '../src/lib/close-codes.js'
import { CloseError, SocketError } from '../src/lib/errors.js'
import type { CloseEventDetail, DataMode } from '../src/message-channel.js'
import type {
  Transport,
  TransportFactory,
  TransportOptions,
} from '../src/transport/transport.js'
import {
  type Awaitable,
  type WebSocketOptions,
  websocketFactory,
} from '../src/websocket.js'

const createWebSocket = (createTransport: TransportFactory) => {
  return <M extends DataMode>(
    url: string | URL | (() => Awaitable<string | URL>),
    options: WebSocketOptions<M> = {},
  ) => {
    return websocketFactory(url, createTransport, options)
  }
}

// One entry per connection the loop will make. Every connection end reaches the
// loop as a throw — a clean close included, as a CloseError carrying its code —
// so both scripted outcomes throw.
type Step =
  | { messages: string[]; end: 'clean'; detail?: CloseEventDetail }
  | { messages: string[]; end: 'error'; error: unknown }

function scripted(steps: Step[]) {
  const urls: string[] = []
  const signals: AbortSignal[] = []
  let index = 0
  const createTransport = ((options) => {
    urls.push(String(options.url))
    signals.push(options.signal)
    const step = steps[index++]
    assert(step, 'scripted transport: script exhausted')
    // A scripted connection is one that opened, so report it the way a real
    // transport would: the loop fires onOpen/onConnect and resets its backoff.
    queueMicrotask(() => options.onOpen(transport))
    const transport: Transport<'auto'> = {
      async send() {},
      close() {},
      protocol: '',
      async *[Symbol.asyncIterator]() {
        for (const m of step.messages) yield m
        if (step.end === 'error') {
          options.onClose({ code: 1006, reason: '', wasClean: false })
          throw step.error
        }
        const detail = step.detail ?? {
          code: CloseCode.Normal,
          reason: '',
          wasClean: true,
        }
        options.onClose(detail)
        throw new CloseError(detail.code, detail.reason, detail.wasClean)
      },
    }
    return transport
  }) as TransportFactory
  return { createTransport, urls, signals }
}

// A transport that opens and then never ends on its own, recording whether its
// teardown signal fired — the loop's only way to end a live connection.
//
// Faithful to the real transports on the point that matters here: aborting the
// signal rejects a parked pull. The loop depends on that, since a `yield*` parked
// on a pull can't observe an abort by itself, so a transport that ignored its
// signal would hang the stream.
function parkingTransport() {
  let tornDown = false
  const createTransport = ((options) => {
    let rejectPull: ((reason: unknown) => void) | undefined
    options.signal.addEventListener('abort', () => {
      tornDown = true
      rejectPull?.(options.signal.reason)
    })
    queueMicrotask(() => options.onOpen(transport))
    const transport: Transport<'auto'> = {
      async send() {},
      close() {},
      protocol: '',
      [Symbol.asyncIterator]: () => ({
        next: () =>
          new Promise<never>((_resolve, reject) => {
            rejectPull = reject
          }),
        return: async () => ({ value: undefined, done: true as const }),
      }),
    }
    return transport
  }) as TransportFactory
  return { createTransport, wasTornDown: () => tornDown }
}

// maxReconnectSeconds: 0 caps the backoff at 0ms, so reconnect tests don't wait.
const noBackoff = { maxReconnectSeconds: 0 }

async function drain(
  gen: AsyncGenerator<unknown, void, unknown>,
): Promise<unknown[]> {
  const out: unknown[] = []
  for await (const m of gen) out.push(m)
  return out
}

describe(createWebSocket, () => {
  it('yields messages then ends on a fatal clean close', async () => {
    const { createTransport } = scripted([
      { messages: ['a', 'b'], end: 'clean' },
    ])
    const websocket = createWebSocket(createTransport)
    // A server-sent 1000 is fatal under the default policy, and a clean end
    // completes the stream rather than rejecting.
    expect(await drain(websocket('ws://x', noBackoff))).toEqual(['a', 'b'])
  })

  it('spans reconnects transparently', async () => {
    const { createTransport } = scripted([
      { messages: ['a'], end: 'error', error: new SocketError(new Error('x')) },
      { messages: ['b'], end: 'clean' },
    ])
    const websocket = createWebSocket(createTransport)
    expect(await drain(websocket('ws://x', noBackoff))).toEqual(['a', 'b'])
  })

  it('re-invokes a url function on every attempt', async () => {
    const { createTransport, urls } = scripted([
      { messages: [], end: 'error', error: new SocketError(new Error('x')) },
      { messages: [], end: 'clean' },
    ])
    const websocket = createWebSocket(createTransport)
    let n = 0
    await drain(websocket(() => `ws://x/${n++}`, noBackoff))
    expect(urls).toEqual(['ws://x/0', 'ws://x/1'])
  })

  it('awaits an async url function', async () => {
    const { createTransport, urls } = scripted([{ messages: [], end: 'clean' }])
    const websocket = createWebSocket(createTransport)
    await drain(websocket(async () => 'ws://async', noBackoff))
    expect(urls).toEqual(['ws://async'])
  })

  it('classifies a url function failure like a failed dial', async () => {
    const { createTransport, urls } = scripted([
      { messages: ['a'], end: 'clean' },
    ])
    const websocket = createWebSocket(createTransport)
    const failure = new SocketError(new Error('lookup failed'))
    const onReconnect = vi.fn()
    let n = 0
    const url = async () => {
      if (n++ === 0) throw failure
      return 'ws://x'
    }
    expect(await drain(websocket(url, { ...noBackoff, onReconnect }))).toEqual([
      'a',
    ])
    expect(onReconnect).toHaveBeenCalledExactlyOnceWith(failure, { attempt: 0 })
    expect(urls).toEqual(['ws://x'])
  })

  it('reports a fatal url function failure to onError', async () => {
    const { createTransport, urls } = scripted([])
    const websocket = createWebSocket(createTransport)
    const failure = new Error('no url')
    const onError = vi.fn()
    const url = () => {
      throw failure
    }
    await expect(drain(websocket(url, { onError }))).rejects.toBe(failure)
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure)
    expect(urls).toEqual([])
  })

  it('tears each connection down when it ends', async () => {
    const { createTransport, signals } = scripted([
      { messages: [], end: 'error', error: new SocketError(new Error('x')) },
      { messages: [], end: 'clean' },
    ])
    const websocket = createWebSocket(createTransport)
    await drain(websocket('ws://x', noBackoff))
    // A transport has no close method, so its signal is the only teardown: every
    // connection's must be aborted or the socket leaks.
    expect(signals).toHaveLength(2)
    expect(signals.every((s) => s.aborted)).toBe(true)
  })

  describe('reconnect policy', () => {
    it('reconnects on 1001 and stops on 1000 by default', async () => {
      const { createTransport } = scripted([
        {
          messages: ['a'],
          end: 'clean',
          detail: {
            code: CloseCode.GoingAway,
            reason: 'restart',
            wasClean: true,
          },
        },
        { messages: ['b'], end: 'clean' }, // 1000: fatal
      ])
      const websocket = createWebSocket(createTransport)
      expect(await drain(websocket('ws://x', noBackoff))).toEqual(['a', 'b'])
    })

    it('reports a fatal error to onError, not onReconnect', async () => {
      const fatal = new CloseError(CloseCode.ProtocolError, 'protocol', false)
      const { createTransport } = scripted([
        { messages: [], end: 'error', error: fatal },
      ])
      const onError = vi.fn()
      const onReconnect = vi.fn()
      const websocket = createWebSocket(createTransport)
      await expect(
        drain(websocket('ws://x', { ...noBackoff, onError, onReconnect })),
      ).rejects.toBe(fatal)
      // The error the iterator rejects with is also the one onError sees, so a
      // caller can handle it in either place.
      expect(onError).toHaveBeenCalledWith(fatal)
      expect(onReconnect).not.toHaveBeenCalled()
    })

    it('reports a retried error to onReconnect, not onError', async () => {
      const retryable = new SocketError(new Error('x'))
      const { createTransport } = scripted([
        { messages: [], end: 'error', error: retryable },
        { messages: [], end: 'clean' },
      ])
      const onError = vi.fn()
      const onReconnect = vi.fn()
      const websocket = createWebSocket(createTransport)
      await drain(websocket('ws://x', { ...noBackoff, onError, onReconnect }))
      // A swallowed failure surfaces nowhere else: the stream kept going, so the
      // consumer never sees this error unless it observes onReconnect.
      expect(onReconnect).toHaveBeenCalledWith(retryable, { attempt: 0 })
      expect(onError).not.toHaveBeenCalled()
    })

    it('makes every failure fatal when shouldReconnect is false', async () => {
      const retryable = new SocketError(new Error('x'))
      const { createTransport } = scripted([
        { messages: [], end: 'error', error: retryable },
      ])
      const websocket = createWebSocket(createTransport)
      await expect(
        drain(websocket('ws://x', { shouldReconnect: false })),
      ).rejects.toBe(retryable)
    })

    it('lets a custom policy replace the default classification', async () => {
      const { createTransport } = scripted([
        { messages: ['a'], end: 'clean' }, // 1000: the default would stop here
        {
          messages: ['b'],
          end: 'clean',
          detail: {
            code: CloseCode.ProtocolError,
            reason: '',
            wasClean: false,
          },
        },
      ])
      const attempts: number[] = []
      const websocket = createWebSocket(createTransport)
      const gen = websocket('ws://x', {
        ...noBackoff,
        shouldReconnect: (error, attempt) => {
          attempts.push(attempt)
          return error instanceof CloseError && error.code === CloseCode.Normal
        },
      })
      await expect(drain(gen)).rejects.toBeInstanceOf(CloseError)
      // The second reports attempt 1: its connection closed (1002) as soon as it
      // opened, too soon to start the backoff over (see stableAfterMs).
      expect(attempts).toEqual([0, 1])
    })
  })

  describe('hooks', () => {
    it('fires onOpen once and onConnect per connection', async () => {
      const { createTransport } = scripted([
        { messages: [], end: 'error', error: new SocketError(new Error('x')) },
        { messages: [], end: 'error', error: new SocketError(new Error('y')) },
        { messages: [], end: 'clean' },
      ])
      const onOpen = vi.fn()
      const onConnect = vi.fn()
      const websocket = createWebSocket(createTransport)
      await drain(websocket('ws://x', { ...noBackoff, onOpen, onConnect }))
      // onOpen bookends the stream; onConnect covers every connection, the first
      // included — so a consumer wanting "every connection" wires one hook, not
      // two with identical bodies.
      expect(onOpen).toHaveBeenCalledTimes(1)
      expect(onConnect).toHaveBeenCalledTimes(3)
      expect(onOpen.mock.calls[0]).toEqual([])
      expect(typeof onConnect.mock.calls[0]?.[0]?.send).toBe('function')
    })

    it('pairs onConnect with onDisconnect, and reports failed dials as errors only', async () => {
      // A stream stuck retrying must not report a disconnect per attempt. A dial
      // that never connected produces neither onConnect nor onDisconnect, only an
      // onError.
      let attempt = 0
      const createTransport = ((options) => {
        const n = attempt++
        const transport: Transport<'auto'> = {
          async send() {},
          close() {},
          protocol: '',
          async *[Symbol.asyncIterator]() {
            if (n === 0) {
              options.onOpen(transport)
              yield 'one'
            }
            // Later dials never open at all.
            options.onClose({ code: 1006, reason: '', wasClean: false })
            throw new SocketError(new Error(`dial ${n}`))
          },
        }
        return transport
      }) as TransportFactory

      const onConnect = vi.fn()
      const onDisconnect = vi.fn()
      const onError = vi.fn()
      const onReconnect = vi.fn()
      const websocket = createWebSocket(createTransport)
      await expect(
        drain(
          websocket('ws://x', {
            ...noBackoff,
            onConnect,
            onDisconnect,
            onError,
            onReconnect,
            shouldReconnect: (_error, attemptNo) => attemptNo < 3,
          }),
        ),
      ).rejects.toBeInstanceOf(SocketError)

      expect(onConnect).toHaveBeenCalledTimes(1)
      expect(onDisconnect).toHaveBeenCalledTimes(1)
      // One onReconnect per retried dial, then exactly one onError when the
      // policy finally declines.
      expect(onReconnect.mock.calls.length).toBeGreaterThan(1)
      expect(onError).toHaveBeenCalledTimes(1)
    })

    it('fires onClose exactly once with the last close detail', async () => {
      const { createTransport } = scripted([
        {
          messages: [],
          end: 'clean',
          detail: { code: CloseCode.Normal, reason: 'bye', wasClean: true },
        },
      ])
      const onClose = vi.fn()
      const websocket = createWebSocket(createTransport)
      await drain(websocket('ws://x', { ...noBackoff, onClose }))
      expect(onClose).toHaveBeenCalledTimes(1)
      expect(onClose).toHaveBeenCalledWith({
        code: CloseCode.Normal,
        reason: 'bye',
        wasClean: true,
      })
    })

    it('fires onClose on a consumer break', async () => {
      const { createTransport } = scripted([
        { messages: ['a', 'b'], end: 'clean' },
      ])
      const onClose = vi.fn()
      const websocket = createWebSocket(createTransport)
      for await (const m of websocket('ws://x', { ...noBackoff, onClose })) {
        expect(m).toBe('a')
        break
      }
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('tears the connection down on a consumer break', async () => {
      const { createTransport, signals } = scripted([
        { messages: ['a', 'b'], end: 'clean' },
      ])
      const websocket = createWebSocket(createTransport)
      for await (const _ of websocket('ws://x', noBackoff)) break
      // A break resumes the generator at its `yield*`, so the teardown has to live
      // in a `finally` to run at all.
      expect(signals[0]?.aborted).toBe(true)
    })

    it('reports an abnormal close when no connection ever closed', async () => {
      // A transport that throws at construction: nothing connected, so no close
      // detail was ever captured and 1006 is the honest answer. Every other path
      // reports the transport's own detail, since a transport settles its
      // iteration only after its socket has closed.
      const createTransport = (() => {
        throw new SocketError(new Error('dns'))
      }) as unknown as TransportFactory
      const onClose = vi.fn()
      const websocket = createWebSocket(createTransport)
      await expect(
        drain(websocket('ws://x', { shouldReconnect: false, onClose })),
      ).rejects.toBeInstanceOf(SocketError)
      expect(onClose).toHaveBeenCalledWith({
        code: CloseCode.Abnormal,
        reason: '',
        wasClean: false,
      })
    })

    it('does not fire onClose for a generator that was never pulled', async () => {
      const { createTransport } = scripted([{ messages: [], end: 'clean' }])
      const onClose = vi.fn()
      const websocket = createWebSocket(createTransport)
      // Creating a generator runs none of its body: no lifecycle, no onClose.
      websocket('ws://x', { ...noBackoff, onClose })
      await Promise.resolve()
      expect(onClose).not.toHaveBeenCalled()
    })

    it('surfaces a throwing hook as an uncaught exception without failing the stream', async () => {
      const { createTransport } = scripted([{ messages: ['a'], end: 'clean' }])
      const websocket = createWebSocket(createTransport)
      const thrown = new Error('bad hook')
      // invokeHook rethrows on a microtask, so a bad hook crashes visibly rather
      // than unwinding through the loop's state. Intercept the process-level
      // exception so the deliberate crash is asserted rather than escaping into
      // the runner, which would fail the suite.
      const uncaught = new Promise<unknown>((resolve) => {
        process.once('uncaughtException', resolve)
      })
      const messages = await drain(
        websocket('ws://x', {
          ...noBackoff,
          onOpen: () => {
            throw thrown
          },
        }),
      )
      // The stream is unaffected by the hook's failure...
      expect(messages).toEqual(['a'])
      // ...and the error still reached the process, rather than being swallowed.
      await expect(uncaught).resolves.toBe(thrown)
    })
  })

  describe('signal', () => {
    it('rejects the first pull when already aborted', async () => {
      const { createTransport } = scripted([])
      const websocket = createWebSocket(createTransport)
      const reason = new Error('nope')
      // The body doesn't run until the first pull, so this is where it lands.
      const gen = websocket('ws://x', { signal: AbortSignal.abort(reason) })
      await expect(gen.next()).rejects.toBe(reason)
    })

    it('rejects the iterator with the abort reason mid-stream', async () => {
      const controller = new AbortController()
      const { createTransport } = parkingTransport()
      const websocket = createWebSocket(createTransport)
      const reason = new Error('stopped')
      const gen = websocket('ws://x', { signal: controller.signal })
      const pull = gen.next()
      controller.abort(reason)
      await expect(pull).rejects.toBe(reason)
    })

    it('tears the live connection down on abort', async () => {
      const controller = new AbortController()
      const { createTransport, wasTornDown } = parkingTransport()
      const websocket = createWebSocket(createTransport)
      const gen = websocket('ws://x', { signal: controller.signal })
      const pull = gen.next()
      controller.abort(new Error('stop'))
      await expect(pull).rejects.toThrow('stop')
      expect(wasTornDown()).toBe(true)
    })

    it('fires onClose exactly once on abort', async () => {
      const controller = new AbortController()
      const { createTransport } = parkingTransport()
      const onClose = vi.fn()
      const websocket = createWebSocket(createTransport)
      const gen = websocket('ws://x', { signal: controller.signal, onClose })
      const pull = gen.next()
      controller.abort(new Error('stop'))
      await expect(pull).rejects.toThrow('stop')
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('does not reconnect after an abort', async () => {
      const controller = new AbortController()
      const { createTransport, urls } = scripted([
        { messages: [], end: 'error', error: new SocketError(new Error('x')) },
        { messages: [], end: 'clean' },
      ])
      const websocket = createWebSocket(createTransport)
      const gen = websocket('ws://x', {
        ...noBackoff,
        signal: controller.signal,
      })
      // Abort before the first pull. The first attempt still runs, but its failure
      // has to surface the abort reason rather than being retried.
      const pull = gen.next()
      controller.abort(new Error('stop'))
      await expect(pull).rejects.toThrow()
      expect(urls.length).toBeLessThanOrEqual(1)
    })
  })

  describe('throw()', () => {
    // Stands in for a message that proves the connection unusable, the way an
    // XRPC error frame does.
    class BadMessageError extends Error {}

    it('ends the connection and classifies the error like a connection failure', async () => {
      const { createTransport, signals } = scripted([
        { messages: ['a', 'bad', 'lost'], end: 'clean' },
        { messages: ['b'], end: 'clean' },
      ])
      const onReconnect = vi.fn()
      const onError = vi.fn()
      const websocket = createWebSocket(createTransport)
      const gen = websocket('ws://x', {
        ...noBackoff,
        onReconnect,
        onError,
        shouldReconnect: (error) => error instanceof BadMessageError,
      })
      expect(await gen.next()).toEqual({ value: 'a', done: false })
      expect(await gen.next()).toEqual({ value: 'bad', done: false })
      // 'lost' was buffered behind the bad message on the same connection, so it
      // is discarded with it rather than yielded from a connection the caller
      // just declared unusable.
      expect(await gen.throw(new BadMessageError())).toEqual({
        value: 'b',
        done: false,
      })
      expect(onReconnect).toHaveBeenCalledExactlyOnceWith(
        expect.any(BadMessageError),
        { attempt: 0 },
      )
      expect(signals[0].aborted).toBe(true)
      expect(await gen.next()).toEqual({ value: undefined, done: true })
      expect(onError).not.toHaveBeenCalled()
    })

    it('rejects with the error when the policy declines to retry', async () => {
      const { createTransport, urls } = scripted([
        { messages: ['bad'], end: 'clean' },
        { messages: ['b'], end: 'clean' },
      ])
      const onError = vi.fn()
      const websocket = createWebSocket(createTransport)
      const gen = websocket('ws://x', { ...noBackoff, onError })
      await gen.next()
      // The default policy only retries ws-client's own retryable errors.
      const error = new BadMessageError()
      await expect(gen.throw(error)).rejects.toBe(error)
      expect(onError).toHaveBeenCalledExactlyOnceWith(error)
      expect(urls).toHaveLength(1)
    })
  })

  describe('per-attempt state', () => {
    it('fails fast when the transport cannot be constructed', async () => {
      // The transports fail loudly at construction on purpose: a malformed url,
      // browser `headers`, no global WebSocket. There is no socket on that path
      // and so no close to wait for, and a caller's likeliest misconfiguration
      // should surface at once rather than after any teardown delay.
      const boom = new SocketError(new Error('cannot construct'))
      const createTransport = (() => {
        throw boom
      }) as unknown as TransportFactory
      const websocket = createWebSocket(createTransport)
      const started = Date.now()
      await expect(
        drain(websocket('ws://x', { shouldReconnect: false })),
      ).rejects.toBe(boom)
      expect(Date.now() - started).toBeLessThan(250)
    })

    it('does not report an earlier connection detail as the stream ending', async () => {
      // A detail belongs to the attempt that produced it. If a later dial fails
      // before ever connecting, the stream did not end with the previous
      // connection's close, and reporting that would misstate the outcome.
      let attempt = 0
      const dialFailure = new SocketError(new Error('dial refused'))
      const createTransport = ((options) => {
        if (attempt++ > 0) throw dialFailure
        const transport: Transport<'auto'> = {
          async send() {},
          close() {},
          protocol: '',
          async *[Symbol.asyncIterator]() {
            options.onOpen(transport)
            yield 'from the first connection'
            const detail = {
              code: CloseCode.GoingAway,
              reason: 'bye',
              wasClean: true,
            }
            options.onClose(detail)
            throw new CloseError(detail.code, detail.reason, detail.wasClean)
          },
        }
        return transport
      }) as TransportFactory

      const onClose = vi.fn()
      const websocket = createWebSocket(createTransport)
      await expect(
        drain(
          websocket('ws://x', {
            ...noBackoff,
            onClose,
            shouldReconnect: (_error, n) => n < 1,
          }),
        ),
      ).rejects.toBe(dialFailure)
      // Not { code: 1001, reason: 'bye' } from the connection before it.
      expect(onClose).toHaveBeenCalledWith({
        code: CloseCode.Abnormal,
        reason: '',
        wasClean: false,
      })
    })
  })

  describe('backoff', () => {
    // The backoffs before each of two reconnects: the second follows a
    // connection that opened, then ended as `second` does (by default, failed).
    // Each is drawn at 125% of its base (1s, then 2s unless the backoff started
    // over).
    async function backoffs(
      options: WebSocketOptions<'auto'> = {},
      second: Step = {
        messages: ['a'],
        end: 'error',
        error: new SocketError(new Error('2')),
      },
    ) {
      using _random = vi.spyOn(Math, 'random').mockReturnValue(0.75)
      const { createTransport } = scripted([
        { messages: [], end: 'error', error: new SocketError(new Error('1')) },
        second,
        { messages: [], end: 'clean' },
      ])
      const delays: number[] = []
      using _spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
        fn: () => void,
        ms?: number,
      ) => {
        delays.push(ms ?? 0)
        fn()
        return 0
      }) as unknown as typeof setTimeout)
      const websocket = createWebSocket(createTransport)
      await drain(websocket('ws://x', options))
      expect(delays).toHaveLength(2)
      return delays
    }

    it('escalates across connections that fail before stableAfterMs', async () => {
      // A scripted connection fails as soon as its messages are read.
      expect(await backoffs()).toEqual([1250, 2500])
    })

    it('starts over after a connection that stayed up for stableAfterMs', async () => {
      let now = 0
      using _now = vi
        .spyOn(performance, 'now')
        .mockImplementation(() => (now += 5000))
      // Both first-attempt-sized: the second connection was up for 5s.
      expect(await backoffs()).toEqual([1250, 1250])
    })

    it('starts over after a normal close, however soon it comes', async () => {
      // A server that closes after each batch, re-dialed by the policy. The
      // last connection's plain 1000 ends the stream.
      const delays = await backoffs(
        {
          shouldReconnect: (error) =>
            error instanceof SocketError ||
            (error instanceof CloseError && error.reason === 'batch'),
        },
        {
          messages: ['a'],
          end: 'clean',
          detail: { code: CloseCode.Normal, reason: 'batch', wasClean: true },
        },
      )
      expect(delays).toEqual([1250, 1250])
    })

    it('starts over after any connection that opens with a stableAfterMs of 0', async () => {
      expect(await backoffs({ stableAfterMs: 0 })).toEqual([1250, 1250])
    })
  })

  it('restarts the backoff only after a stable connection', async () => {
    const { createTransport } = scripted([
      { messages: [], end: 'error', error: new SocketError(new Error('1')) },
      { messages: ['a'], end: 'error', error: new SocketError(new Error('2')) },
      { messages: [], end: 'clean' },
    ])
    const delays: number[] = []
    // Pin the jitter: the jittered ranges of the first two backoffs overlap.
    using _random = vi.spyOn(Math, 'random').mockReturnValue(0.5)
    using _spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      fn: () => void,
      ms?: number,
    ) => {
      delays.push(ms ?? 0)
      fn()
      return 0
    }) as unknown as typeof setTimeout)
    const websocket = createWebSocket(createTransport)
    await drain(websocket('ws://x', { stableAfterMs: 60_000 }))
    // The open in between was too short-lived to restart the backoff, so the
    // second backoff escalates.
    expect(delays).toEqual([1000, 2000])
  })

  it('forwards the dial and payload options to the transport', async () => {
    const seen: TransportOptions<DataMode>[] = []
    const { createTransport } = scripted([{ messages: [], end: 'clean' }])
    const capturing = ((options) => {
      seen.push(options)
      return createTransport(options)
    }) as TransportFactory
    const lookup = () => {}
    const websocket = createWebSocket(capturing)
    await drain(
      websocket('ws://x', {
        heartbeat: { intervalMs: 20_000, timeoutMs: 10_000 },
        handshakeTimeoutMs: 5_000,
        maxPayload: 4_194_304,
        lookup,
      }),
    )
    expect(seen[0]).toMatchObject({
      heartbeat: { intervalMs: 20_000, timeoutMs: 10_000 },
      handshakeTimeoutMs: 5_000,
      maxPayload: 4_194_304,
      lookup,
    })
  })

  describe('beforeReconnect', () => {
    it('holds the redial until it resolves', async () => {
      const { createTransport, urls } = scripted([
        {
          messages: ['a'],
          end: 'error',
          error: new SocketError(new Error('x')),
        },
        { messages: ['b'], end: 'clean' },
      ])
      let release!: () => void
      const beforeReconnect = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            release = resolve
          }),
      )
      const websocket = createWebSocket(createTransport)
      const gen = websocket('ws://x', { ...noBackoff, beforeReconnect })
      expect(await gen.next()).toEqual({ value: 'a', done: false })
      const pull = gen.next()
      await vi.waitFor(() =>
        expect(beforeReconnect).toHaveBeenCalledWith({
          attempt: 0,
          signal: expect.any(AbortSignal),
        }),
      )
      // Well past the (zero) backoff: only the gate holds the redial now.
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(urls).toHaveLength(1)
      release()
      expect(await pull).toEqual({ value: 'b', done: false })
      expect(urls).toHaveLength(2)
      await gen.return()
    })

    it('ends the stream with its rejection', async () => {
      const { createTransport, urls } = scripted([
        { messages: [], end: 'error', error: new SocketError(new Error('x')) },
      ])
      const refusal = new Error('refused')
      const onClose = vi.fn()
      const websocket = createWebSocket(createTransport)
      await expect(
        drain(
          websocket('ws://x', {
            beforeReconnect: async () => {
              throw refusal
            },
            onClose,
          }),
        ),
      ).rejects.toBe(refusal)
      expect(urls).toHaveLength(1)
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    // A `beforeReconnect` that settles when its signal aborts.
    function settlesOnAbort(signal: AbortSignal, error: unknown) {
      return new Promise<never>((_resolve, reject) => {
        if (signal.aborted) reject(error)
        signal.addEventListener('abort', () => reject(error), { once: true })
      })
    }

    it('hands it an aborted signal when the stream aborted before the wait', async () => {
      const { createTransport } = scripted([
        { messages: [], end: 'error', error: new SocketError(new Error('x')) },
      ])
      const controller = new AbortController()
      const reason = new Error('stop')
      let handedAborted: boolean | undefined
      const websocket = createWebSocket(createTransport)
      const gen = websocket('ws://x', {
        signal: controller.signal,
        shouldReconnect: () => {
          controller.abort(reason)
          return true
        },
        beforeReconnect: ({ signal }) => {
          handedAborted = signal.aborted
          return settlesOnAbort(signal, signal.reason)
        },
      })
      await expect(gen.next()).rejects.toBe(reason)
      expect(handedAborted).toBe(true)
    })

    it('surfaces the abort reason once the signal aborts', async () => {
      const { createTransport } = scripted([
        { messages: [], end: 'error', error: new SocketError(new Error('x')) },
      ])
      const controller = new AbortController()
      const reason = new Error('stop')
      const websocket = createWebSocket(createTransport)
      const gen = websocket('ws://x', {
        ...noBackoff,
        signal: controller.signal,
        beforeReconnect: ({ signal }) => {
          queueMicrotask(() => controller.abort(reason))
          return settlesOnAbort(signal, new Error('gate stopped'))
        },
      })
      await expect(gen.next()).rejects.toBe(reason)
    })
  })
})
