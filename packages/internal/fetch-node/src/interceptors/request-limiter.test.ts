import { once } from 'node:events'
import http from 'node:http'
import { PassThrough } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { assert, beforeAll, describe, expect, it, test, vi } from 'vitest'
import { buildSafeDispatcher } from '../safe-dispatcher.js'
import type { DispatchControllerHandler } from './dispatch-handler.js'
import {
  RequestLimitExceededError,
  RequestLimiter,
  limiterInterceptor,
} from './request-limiter.js'
import { RequestTimeoutError } from './request-timeout.js'

type Observed = {
  state: 'pending' | 'granted' | 'rejected'
  error?: unknown
}

const observe = (acquisition: Promise<() => void>): Observed => {
  const observed: Observed = { state: 'pending' }
  acquisition.then(
    () => {
      observed.state = 'granted'
    },
    (error: unknown) => {
      observed.state = 'rejected'
      observed.error = error
    },
  )
  return observed
}

describe('RequestLimiter', () => {
  // These tests advance time themselves, hence a chain of their own: the
  // others wait on real sockets.
  const it = test.extend('fakeTimers', { auto: true }, ({}, { onCleanup }) => {
    vi.useFakeTimers()
    onCleanup(() => {
      vi.useRealTimers()
    })
  })

  it('grants at most N acquisitions in any 1000 ms window', async () => {
    const limiter = new RequestLimiter({
      maxRequestsPerSecond: 2,
      maxConcurrentRequests: 100,
      maxQueuedRequests: 100,
      maxQueueMs: 60_000,
    })

    const first = observe(limiter.acquire())
    await vi.advanceTimersByTimeAsync(400)
    const second = observe(limiter.acquire())
    const third = observe(limiter.acquire())
    const fourth = observe(limiter.acquire())

    // 1 ms before the first grant leaves the window
    await vi.advanceTimersByTimeAsync(599)
    expect([first, second, third, fourth].map((o) => o.state)).toEqual([
      'granted',
      'granted',
      'pending',
      'pending',
    ])

    // The first grant (t=0) has left the window; the second (t=400) has not
    await vi.advanceTimersByTimeAsync(1)
    expect([third.state, fourth.state]).toEqual(['granted', 'pending'])

    await vi.advanceTimersByTimeAsync(399)
    expect(fourth.state).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)
    expect(fourth.state).toBe('granted')
  })

  it('holds the M+1th acquisition until an in-flight grant is released', async () => {
    const limiter = new RequestLimiter({
      maxRequestsPerSecond: 1000,
      maxConcurrentRequests: 2,
      maxQueuedRequests: 100,
      maxQueueMs: 60_000,
    })

    const release = await limiter.acquire()
    await limiter.acquire()
    const third = observe(limiter.acquire())

    // Time alone does not free a slot
    await vi.advanceTimersByTimeAsync(5000)
    expect(third.state).toBe('pending')

    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(third.state).toBe('granted')
  })

  it('frees one slot when a release function is called twice', async () => {
    const limiter = new RequestLimiter({
      maxRequestsPerSecond: 1000,
      maxConcurrentRequests: 2,
      maxQueuedRequests: 100,
      maxQueueMs: 60_000,
    })

    const release = await limiter.acquire()
    await limiter.acquire()
    const third = observe(limiter.acquire())
    const fourth = observe(limiter.acquire())

    release()
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect([third.state, fourth.state]).toEqual(['granted', 'pending'])
  })

  it('rejects an acquisition when the queue is full', async () => {
    const limiter = new RequestLimiter({
      maxRequestsPerSecond: 2,
      maxConcurrentRequests: 100,
      maxQueuedRequests: 3,
      maxQueueMs: 60_000,
    })

    const granted = [limiter.acquire(), limiter.acquire()].map(observe)
    const queued = [
      limiter.acquire(),
      limiter.acquire(),
      limiter.acquire(),
    ].map(observe)
    const overflow = observe(limiter.acquire())

    await vi.advanceTimersByTimeAsync(0)
    expect(granted.map((o) => o.state)).toEqual(['granted', 'granted'])
    expect(queued.map((o) => o.state)).toEqual([
      'pending',
      'pending',
      'pending',
    ])
    expect(overflow.state).toBe('rejected')
    expect(overflow.error).toBeInstanceOf(RequestLimitExceededError)
    // 3 queued requests drain in 1.5 s at 2 requests per second
    expect(overflow.error).toMatchObject({ retryAfterMs: 1500 })
  })

  it('grants an acquisition that need not wait even with no queue', async () => {
    const limiter = new RequestLimiter({
      maxRequestsPerSecond: 1,
      maxConcurrentRequests: 100,
      maxQueuedRequests: 0,
      maxQueueMs: 60_000,
    })

    const first = observe(limiter.acquire())
    const second = observe(limiter.acquire())

    await vi.advanceTimersByTimeAsync(0)
    expect([first.state, second.state]).toEqual(['granted', 'rejected'])
  })

  it('rejects a waiter that has queued for maxQueueMs', async () => {
    const limiter = new RequestLimiter({
      maxRequestsPerSecond: 1000,
      maxConcurrentRequests: 1,
      maxQueuedRequests: 100,
      maxQueueMs: 500,
    })

    const release = await limiter.acquire()
    const early = observe(limiter.acquire())
    await vi.advanceTimersByTimeAsync(200)
    const late = observe(limiter.acquire())

    await vi.advanceTimersByTimeAsync(299)
    expect([early.state, late.state]).toEqual(['pending', 'pending'])

    await vi.advanceTimersByTimeAsync(1)
    expect([early.state, late.state]).toEqual(['rejected', 'pending'])
    expect(early.error).toBeInstanceOf(RequestLimitExceededError)

    // The expired waiter no longer holds a place: the next slot goes to late
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(late.state).toBe('granted')
  })

  // A zero-length queue has no drain time, but "retry after 0 seconds" would
  // bring the caller straight back into the limit that turned it away.
  it('never tells a rejected acquisition to retry sooner than one second', async () => {
    const limiter = new RequestLimiter({
      maxRequestsPerSecond: 1,
      maxConcurrentRequests: 0,
      maxQueuedRequests: 0,
      maxQueueMs: 60_000,
    })
    await limiter.acquire()
    const overflow = observe(limiter.acquire())
    await vi.advanceTimersByTimeAsync(0)
    expect(overflow.state).toBe('rejected')
    expect(overflow.error).toMatchObject({ retryAfterMs: 1000 })
  })

  it('spreads the requests it turns away at the pace it admits them', async () => {
    const limiter = new RequestLimiter({
      maxRequestsPerSecond: 2,
      maxConcurrentRequests: 100,
      maxQueuedRequests: 0,
      maxQueueMs: 60_000,
    })
    await limiter.acquire()
    await limiter.acquire()

    const rejected = [
      limiter.acquire(),
      limiter.acquire(),
      limiter.acquire(),
      limiter.acquire(),
    ].map(observe)
    await vi.advanceTimersByTimeAsync(0)

    // One window to drain, then one more retry every 500 ms (2 per second)
    expect(rejected.map((o) => o.error)).toMatchObject([
      { retryAfterMs: 1000 },
      { retryAfterMs: 1500 },
      { retryAfterMs: 2000 },
      { retryAfterMs: 2500 },
    ])
  })

  it('treats 0 as no limit for the rate and for the in-flight cap', async () => {
    const unrated = new RequestLimiter({
      maxRequestsPerSecond: 0,
      maxConcurrentRequests: 3,
      maxQueuedRequests: 1,
      maxQueueMs: 60_000,
    })
    const releases = await Promise.all([
      unrated.acquire(),
      unrated.acquire(),
      unrated.acquire(),
    ])
    const queued = observe(unrated.acquire())
    const overflow = observe(unrated.acquire())
    await vi.advanceTimersByTimeAsync(0)
    expect([queued.state, overflow.state]).toEqual(['pending', 'rejected'])
    if (!(overflow.error instanceof RequestLimitExceededError)) {
      throw new Error('expected a RequestLimitExceededError')
    }
    // No rate to estimate a drain time from
    expect(overflow.error.retryAfterMs).toBeGreaterThanOrEqual(1000)
    releases[0]()
    await vi.advanceTimersByTimeAsync(0)
    expect(queued.state).toBe('granted')

    const uncapped = new RequestLimiter({
      maxRequestsPerSecond: 3,
      maxConcurrentRequests: 0,
      maxQueuedRequests: 100,
      maxQueueMs: 60_000,
    })
    const granted = [
      uncapped.acquire(),
      uncapped.acquire(),
      uncapped.acquire(),
    ].map(observe)
    const fourth = observe(uncapped.acquire())
    await vi.advanceTimersByTimeAsync(999)
    expect(granted.map((o) => o.state)).toEqual([
      'granted',
      'granted',
      'granted',
    ])
    expect(fourth.state).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)
    expect(fourth.state).toBe('granted')
  })
})

class InspectableLimiter extends RequestLimiter {
  get recordedGrants(): number {
    return this.grantTimes.length
  }
}

describe('RequestLimiter memory', () => {
  it('keeps no record of grants when there is no rate limit', async () => {
    const limiter = new InspectableLimiter({
      maxRequestsPerSecond: 0,
      maxConcurrentRequests: 10,
      maxQueuedRequests: 10,
      maxQueueMs: 1000,
    })

    for (let i = 0; i < 1000; i++) {
      const release = await limiter.acquire()
      release()
    }

    expect(limiter.recordedGrants).toBe(0)
  })
})

describe('RequestLimiter callbacks', () => {
  // These tests advance time themselves, hence a chain of their own: the
  // others wait on real sockets.
  const it = test.extend('fakeTimers', { auto: true }, ({}, { onCleanup }) => {
    vi.useFakeTimers()
    onCleanup(() => {
      vi.useRealTimers()
    })
  })

  it('reports each grant with the time the request waited', async () => {
    const waits: number[] = []
    const limiter = new RequestLimiter({
      maxRequestsPerSecond: 1,
      maxConcurrentRequests: 100,
      maxQueuedRequests: 100,
      maxQueueMs: 60_000,
      onGranted: (waitMs) => waits.push(waitMs),
    })

    await limiter.acquire()
    expect(waits).toEqual([0])

    await vi.advanceTimersByTimeAsync(400)
    const second = observe(limiter.acquire())
    // The first grant (t=0) leaves the window at t=1000
    await vi.advanceTimersByTimeAsync(600)
    expect(second.state).toBe('granted')
    expect(waits).toEqual([0, 600])
  })

  it('reports a request turned away by a full queue', async () => {
    const rejections: string[] = []
    const limiter = new RequestLimiter({
      maxRequestsPerSecond: 1,
      maxConcurrentRequests: 100,
      maxQueuedRequests: 0,
      maxQueueMs: 60_000,
      onRejected: (reason) => rejections.push(reason),
    })

    await limiter.acquire()
    const overflow = observe(limiter.acquire())
    await vi.advanceTimersByTimeAsync(0)
    expect(overflow.state).toBe('rejected')
    expect(rejections).toEqual(['queue_full'])
  })

  it('reports a request that queued too long', async () => {
    const rejections: string[] = []
    const limiter = new RequestLimiter({
      maxRequestsPerSecond: 1000,
      maxConcurrentRequests: 1,
      maxQueuedRequests: 100,
      maxQueueMs: 500,
      onRejected: (reason) => rejections.push(reason),
    })

    await limiter.acquire()
    const waiting = observe(limiter.acquire())
    await vi.advanceTimersByTimeAsync(500)
    expect(waiting.state).toBe('rejected')
    expect(rejections).toEqual(['queue_timeout'])
  })

  it('keeps working when a callback throws', async () => {
    const failing = () => {
      throw new Error('metrics are broken')
    }
    const limiter = new RequestLimiter({
      maxRequestsPerSecond: 1000,
      maxConcurrentRequests: 1,
      maxQueuedRequests: 0,
      maxQueueMs: 60_000,
      onGranted: failing,
      onRejected: failing,
    })

    const release = await limiter.acquire()
    await expect(limiter.acquire()).rejects.toBeInstanceOf(
      RequestLimitExceededError,
    )
    // The slot of the first grant was counted once and is freed once
    release()
    await expect(limiter.acquire()).resolves.toBeInstanceOf(Function)
  })
})

// buildSafeDispatcher() builds an Agent of the undici major that Node.js
// bundles, and translates the handlers of undici 6 for the limiter.
describe.each(['6.29.1', '7.30.1', '8.12.3'])(
  'buildSafeDispatcher limiter with undici %s',
  (version) => {
    beforeAll(() => {
      const spy = vi
        .spyOn(process.versions, 'undici', 'get')
        .mockReturnValue(version)
      return () => spy.mockRestore()
    })

    // A server holding each response until the test answers it
    const it = test.extend('upstream', async ({}, { onCleanup }) => {
      await using stack = new AsyncDisposableStack()
      let arrivals = 0
      const held: http.ServerResponse[] = []
      let holding = true

      // Also answers requests that arrive later, so that cleanup after a failed
      // expectation cannot wait on a request that has not reached the server yet.
      const releaseAll = () => {
        holding = false
        for (const res of held.splice(0)) res.end()
      }

      const server = stack.use(
        http.createServer((_req, res) => {
          arrivals++
          if (holding) held.push(res)
          else res.end()
        }),
      )
      // Before the server closes (the stack disposes in reverse order)
      stack.defer(releaseAll)
      await once(server.listen(0, '127.0.0.1'), 'listening')

      const address = server.address()
      if (address === null || typeof address === 'string') {
        throw new Error('expected a TCP address')
      }

      const cleanup = stack.move()
      onCleanup(() => cleanup.disposeAsync())

      const respond = () => {
        const res = held.shift()
        if (!res) throw new Error('no request is waiting for a response')
        res.end('ok')
      }

      return {
        origin: `http://127.0.0.1:${address.port}`,
        // The requests that have reached the server so far
        arrivals: () => arrivals,
        held,
        respond,
        releaseAll,
      }
    })

    it('sends a request only once the limiter grants it', async ({
      upstream: { origin, arrivals, respond, releaseAll },
    }) => {
      const agent = buildSafeDispatcher({
        ssrfProtection: false,
        limiter: {
          maxRequestsPerSecond: 0,
          maxConcurrentRequests: 1,
          maxQueuedRequests: 10,
          maxQueueMs: 60_000,
        },
      })
      try {
        const first = agent.request({ origin, path: '/', method: 'GET' })
        const second = agent.request({ origin, path: '/', method: 'GET' })

        await sleep(100)
        expect(arrivals()).toBe(1)

        respond()
        await (await first).body.text()
        await sleep(100)
        expect(arrivals()).toBe(2)

        respond()
        await (await second).body.text()
      } finally {
        // Answer anything still waiting first: close() waits for requests in
        // flight, so a failed expectation would otherwise hang the test.
        releaseAll()
        await agent.close()
      }
    })

    it('frees the slot when the response headers arrive, before the body ends', async ({
      upstream: { origin, arrivals, held, respond, releaseAll },
    }) => {
      const agent = buildSafeDispatcher({
        ssrfProtection: false,
        limiter: {
          maxRequestsPerSecond: 0,
          maxConcurrentRequests: 1,
          maxQueuedRequests: 10,
          maxQueueMs: 60_000,
        },
      })
      try {
        const first = agent.request({ origin, path: '/', method: 'GET' })
        const second = agent.request({ origin, path: '/', method: 'GET' })

        await sleep(100)
        expect(arrivals()).toBe(1)

        // Left in `held`, so that cleanup ends it if an expectation fails.
        held[0].write('the start of a body that does not end yet')
        const firstResponse = await first
        await sleep(100)
        expect(arrivals()).toBe(2)

        respond()
        await firstResponse.body.text()
        respond()
        await (await second).body.text()
      } finally {
        releaseAll()
        await agent.close()
      }
    })

    it('holds the slot while a body is streamed, until requestTimeout', async ({
      upstream: { origin, arrivals, releaseAll },
    }) => {
      const agent = buildSafeDispatcher({
        ssrfProtection: false,
        requestTimeout: 500,
        limiter: {
          maxRequestsPerSecond: 0,
          maxConcurrentRequests: 1,
          maxQueuedRequests: 10,
          maxQueueMs: 60_000,
        },
      })
      // A chunk every 100 ms, as a slow client of a proxy would send it
      const upload = new PassThrough()
      const timer = setInterval(() => upload.write('.'), 100)
      try {
        const first = agent.request({
          origin,
          path: '/',
          method: 'POST',
          body: upload,
        })
        const second = agent.request({ origin, path: '/', method: 'GET' })

        await sleep(300)
        expect(arrivals()).toBe(1)

        await expect(first).rejects.toBeInstanceOf(RequestTimeoutError)
        await sleep(100)
        expect(arrivals()).toBe(2)

        releaseAll()
        await (await second).body.text()
      } finally {
        clearInterval(timer)
        upload.destroy()
        releaseAll()
        await agent.close()
      }
    })

    it('frees the slot of a request that failed', async ({
      upstream: { origin, arrivals, respond, releaseAll },
    }) => {
      const agent = buildSafeDispatcher({
        ssrfProtection: false,
        limiter: {
          maxRequestsPerSecond: 0,
          maxConcurrentRequests: 1,
          maxQueuedRequests: 10,
          maxQueueMs: 60_000,
        },
      })
      try {
        // Port 9 (discard) is closed, so the connection is refused.
        const failed = agent.request({
          origin: 'http://127.0.0.1:9',
          path: '/',
          method: 'GET',
        })
        await expect(failed).rejects.toThrow()

        const next = agent.request({ origin, path: '/', method: 'GET' })
        await sleep(100)
        expect(arrivals()).toBe(1)

        respond()
        await (await next).body.text()
      } finally {
        releaseAll()
        await agent.close()
      }
    })

    it('fails a request the limiter turns away with the limiter error', async ({
      upstream: { origin, arrivals, respond, releaseAll },
    }) => {
      const agent = buildSafeDispatcher({
        ssrfProtection: false,
        limiter: {
          maxRequestsPerSecond: 0,
          maxConcurrentRequests: 1,
          maxQueuedRequests: 0,
          maxQueueMs: 60_000,
        },
      })
      try {
        const first = agent.request({ origin, path: '/', method: 'GET' })
        const second = agent.request({ origin, path: '/', method: 'GET' })

        await expect(second).rejects.toBeInstanceOf(RequestLimitExceededError)
        await sleep(100)
        expect(arrivals()).toBe(1)

        respond()
        await (await first).body.text()
      } finally {
        releaseAll()
        await agent.close()
      }
    })
  },
)

describe('limiterInterceptor options', () => {
  const valid = {
    maxRequestsPerSecond: 0,
    maxConcurrentRequests: 0,
    maxQueuedRequests: 0,
    maxQueueMs: 0,
  }

  test.each([
    { note: 'a negative rate', options: { maxRequestsPerSecond: -1 } },
    { note: 'a NaN rate', options: { maxRequestsPerSecond: NaN } },
    { note: 'a fractional rate', options: { maxRequestsPerSecond: 0.5 } },
    { note: 'an infinite rate', options: { maxRequestsPerSecond: Infinity } },
    {
      note: 'a negative in-flight cap',
      options: { maxConcurrentRequests: -1 },
    },
    { note: 'a NaN in-flight cap', options: { maxConcurrentRequests: NaN } },
    { note: 'a negative queue size', options: { maxQueuedRequests: -1 } },
    { note: 'a fractional queue size', options: { maxQueuedRequests: 1.5 } },
    { note: 'a negative queue time', options: { maxQueueMs: -1 } },
    { note: 'a NaN queue time', options: { maxQueueMs: NaN } },
    {
      note: 'a queue time setTimeout cannot wait',
      options: { maxQueueMs: 2 ** 31 },
    },
  ])('refuses $note', ({ options }) => {
    expect(() => limiterInterceptor({ ...valid, ...options })).toThrow(
      TypeError,
    )
  })

  it('returns no interceptor when it sets no limit', () => {
    expect(limiterInterceptor(valid)).toBeUndefined()
  })

  it('accepts the longest queue time setTimeout can wait', () => {
    expect(
      limiterInterceptor({
        ...valid,
        maxConcurrentRequests: 1,
        maxQueueMs: 2 ** 31 - 1,
      }),
    ).toBeTypeOf('function')
  })
})

describe('limiterInterceptor handlers', () => {
  // One request in flight and no queue: a second one is turned away at once.
  const oneAtATime = () => {
    const interceptor = limiterInterceptor({
      maxRequestsPerSecond: 0,
      maxConcurrentRequests: 1,
      maxQueuedRequests: 0,
      maxQueueMs: 60_000,
    })
    assert(interceptor)
    const dispatched: Record<string, (...args: any[]) => unknown>[] = []
    let throwing = false
    const dispatch = interceptor((_opts, handler) => {
      if (throwing) throw new Error('dispatch failed')
      dispatched.push(handler as (typeof dispatched)[number])
      return true
    })
    return {
      dispatch: (handler: DispatchControllerHandler) =>
        dispatch({ origin: 'http://x', path: '/', method: 'GET' }, handler),
      dispatched,
      throwOnDispatch: (value: boolean) => (throwing = value),
    }
  }

  /** Lets every promise callback that is already due run. */
  const settle = () => new Promise((resolve) => setImmediate(resolve))

  it('frees the slot at the response start of a controller handler, and fails one it turns away with onResponseError', async () => {
    const { dispatch, dispatched } = oneAtATime()
    const handler = () => ({
      onRequestStart: vi.fn(),
      onResponseStart: vi.fn(),
      onResponseError: vi.fn(),
    })
    const first = handler()
    const second = handler()

    dispatch(first)
    dispatch(second)
    await settle()
    expect(dispatched).toHaveLength(1)
    expect(second.onResponseError).toHaveBeenCalledWith(
      expect.objectContaining({ aborted: true }),
      expect.any(RequestLimitExceededError),
    )

    dispatched[0].onResponseStart({}, 200, {}, 'OK')
    expect(first.onResponseStart).toHaveBeenCalledWith({}, 200, {}, 'OK')

    dispatch(handler())
    await settle()
    expect(dispatched).toHaveLength(2)
  })

  it('calls the wrapped handler with itself as this', async () => {
    const { dispatch, dispatched } = oneAtATime()
    const controller = {}
    const handler = {
      controller: undefined as unknown,
      onRequestStart(this: { controller: unknown }, c: unknown) {
        this.controller = c
      },
      onResponseStart: vi.fn(function (this: { controller: unknown }) {
        expect(this.controller).toBe(controller)
      }),
      onResponseError() {},
    }

    dispatch(handler)
    await settle()
    dispatched[0].onRequestStart(controller, {})
    dispatched[0].onResponseStart(controller, 200, {}, 'OK')
    expect(handler.onResponseStart).toHaveBeenCalledOnce()
  })

  it('frees the slot of, and fails, a request whose dispatch throws', async () => {
    const { dispatch, dispatched, throwOnDispatch } = oneAtATime()
    const failing = { onResponseError: vi.fn() }

    throwOnDispatch(true)
    dispatch(failing)
    await settle()
    expect(failing.onResponseError).toHaveBeenCalledWith(
      expect.objectContaining({ aborted: true }),
      expect.objectContaining({ message: 'dispatch failed' }),
    )

    throwOnDispatch(false)
    dispatch({ onResponseError: vi.fn() })
    await settle()
    expect(dispatched).toHaveLength(1)
  })
})
