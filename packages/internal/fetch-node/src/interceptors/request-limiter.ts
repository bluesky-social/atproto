import type {
  DispatchControllerHandler,
  DispatchInterceptor,
} from './dispatch-handler.js'

export type RequestLimiterOptions = {
  /** 0 = no rate limit */
  maxRequestsPerSecond: number
  /** 0 = no in-flight cap */
  maxConcurrentRequests: number
  maxQueuedRequests: number
  maxQueueMs: number

  /** `waitMs` is 0 for a request that was granted without queuing. */
  onGranted?: (waitMs: number) => void
  onRejected?: (reason: 'queue_full' | 'queue_timeout') => void
}

const WINDOW_MS = 1000

/** The longest delay `setTimeout` takes. */
const TIMEOUT_MAX = 2 ** 31 - 1

export class RequestLimitExceededError extends Error {
  /**
   * How long to wait before retrying. The limiter spreads the requests it
   * turns away over the time it needs to admit them again, so that they do
   * not all come back at once.
   */
  readonly retryAfterMs: number

  /**
   * The default `retry` of undici does not retry an error whose `code` is not
   * in its `errorCodes`. On undici 6, this is what keeps a retry interceptor
   * from retrying it: undici 6 handlers have no controller to abort.
   */
  readonly code = 'ERR_REQUEST_LIMIT_EXCEEDED'

  constructor(retryAfterMs: number) {
    super('Too many requests to the service')
    this.name = 'RequestLimitExceededError'
    this.retryAfterMs = retryAfterMs
  }
}

type Waiter = {
  resolve: (release: () => void) => void
  expiry?: ReturnType<typeof setTimeout>
  /** Set once the request had to queue. */
  queuedAt?: number
}

/**
 * Limits how fast requests are sent to a service.
 *
 * The rate is a sliding window, not a token bucket: a grant is given only if
 * fewer than `maxRequestsPerSecond` grants were given in the previous second.
 * A token bucket that has filled up lets its whole burst through on top of the
 * steady rate, about twice the configured rate within one second, which is
 * what trips an upstream's per-second limit.
 */
export class RequestLimiter {
  /** Times of the grants still inside the window, oldest first. */
  protected grantTimes: number[] = []
  /** Grants given and not yet released. */
  private inFlight = 0
  private queue: Waiter[] = []
  private timer: ReturnType<typeof setTimeout> | undefined
  /** The retry time the next request turned away gets, on `performance.now()`. */
  private nextRetryAt = 0

  constructor(private readonly options: RequestLimiterOptions) {}

  /**
   * Resolves with a release function once the request may be sent. The caller
   * must call release exactly once when the request has finished.
   */
  acquire(): Promise<() => void> {
    return new Promise((resolve, reject) => {
      const waiter: Waiter = { resolve }
      this.queue.push(waiter)
      this.pump()
      // Pumping only takes from the front, so the new waiter is still queued
      // exactly when it is still last.
      if (this.queue.at(-1) !== waiter) return
      // Checked after pumping so that a request that can be sent now is never
      // turned away by a full (or zero-length) queue.
      if (this.queue.length > this.options.maxQueuedRequests) {
        this.queue.pop()
        this.report(this.options.onRejected, 'queue_full')
        reject(new RequestLimitExceededError(this.retryAfterMs()))
        return
      }
      waiter.queuedAt = performance.now()
      waiter.expiry = setTimeout(() => {
        this.queue.splice(this.queue.indexOf(waiter), 1)
        this.report(this.options.onRejected, 'queue_timeout')
        reject(new RequestLimitExceededError(this.retryAfterMs()))
      }, this.options.maxQueueMs)
    })
  }

  /**
   * A callback that throws must not change what happens to a request: a throw
   * between counting a grant and handing it out would leak the slot.
   */
  private report<A>(callback: ((arg: A) => void) | undefined, arg: A): void {
    if (!callback) return
    try {
      callback(arg)
    } catch {
      // Metrics only: there is nothing useful to do with the failure here.
    }
  }

  /**
   * How long a request turned away should wait before it retries. Each one
   * gets the next free retry time, one admission interval after the one
   * before, so that the requests turned away together come back at the pace
   * the limit admits them.
   */
  private retryAfterMs(): number {
    const now = performance.now()
    const at = Math.max(now + this.queueDrainMs(), this.nextRetryAt)
    this.nextRetryAt = at + this.admissionIntervalMs()
    return Math.ceil(at - now)
  }

  /**
   * The interval at which the limit admits requests. With an in-flight cap
   * only, a request is assumed to hold its slot for one window.
   */
  private admissionIntervalMs(): number {
    const { maxRequestsPerSecond: rate, maxConcurrentRequests: cap } =
      this.options
    const perWindow = rate > 0 ? rate : cap
    return perWindow > 0 ? WINDOW_MS / perWindow : 0
  }

  /**
   * Estimated time for the current queue to drain at the configured rate, and
   * never less than one window: a short or zero-length queue drains at once,
   * but a caller told to retry at once comes straight back into the limit.
   */
  private queueDrainMs(): number {
    const rate = this.options.maxRequestsPerSecond
    if (rate === 0) return WINDOW_MS
    return Math.max(
      WINDOW_MS,
      Math.ceil((this.queue.length / rate) * WINDOW_MS),
    )
  }

  private pump(): void {
    clearTimeout(this.timer)
    this.timer = undefined

    while (this.queue.length > 0) {
      // No timer needed: the release of an in-flight grant pumps again.
      const cap = this.options.maxConcurrentRequests
      if (cap > 0 && this.inFlight >= cap) return
      // Monotonic clock: a wall clock step would stall the queue or let a
      // burst through.
      const now = performance.now()
      const wait = this.rateWaitMs(now)
      if (wait > 0) {
        this.timer = setTimeout(() => this.pump(), Math.ceil(wait))
        return
      }
      const waiter = this.queue.shift()
      if (!waiter) return
      clearTimeout(waiter.expiry)
      // With no rate limit nothing reads or prunes these, so recording them
      // would grow without bound.
      if (this.options.maxRequestsPerSecond > 0) this.grantTimes.push(now)
      this.inFlight++
      const waitMs = waiter.queuedAt === undefined ? 0 : now - waiter.queuedAt
      this.report(this.options.onGranted, waitMs)
      let released = false
      waiter.resolve(() => {
        // A caller that reports both an end and an error for one request
        // would otherwise free two slots and lift the cap for good.
        if (released) return
        released = true
        this.inFlight--
        this.pump()
      })
    }
  }

  /** How long until the rate allows another grant; 0 when it does now. */
  private rateWaitMs(now: number): number {
    if (this.options.maxRequestsPerSecond === 0) return 0
    while (
      this.grantTimes.length > 0 &&
      this.grantTimes[0] <= now - WINDOW_MS
    ) {
      this.grantTimes.shift()
    }
    if (this.grantTimes.length < this.options.maxRequestsPerSecond) return 0
    return this.grantTimes[0] + WINDOW_MS - now
  }
}

/**
 * An undici interceptor that holds each request until the limiter grants it,
 * or `undefined` when `options` sets no limit. Inside the retry interceptor,
 * it sees every attempt, so retries count against the limit too.
 *
 * A request keeps its in-flight slot only while the service is working on it:
 * from when it is sent until the response headers arrive. Whoever reads the
 * response, or writes a streamed request body (such as the client of a proxy),
 * must not be able to decide how long a slot is kept, so the slot does not
 * wait for the response body, and a request whose own body is a stream takes
 * no slot at all (it still waits for the limit like any other request before
 * it is sent).
 *
 * @throws {TypeError} if a limit is not a non-negative integer, or if
 * `maxQueueMs` is larger than `setTimeout` takes.
 */
export function limiterInterceptor(
  options: RequestLimiterOptions,
): DispatchInterceptor | undefined {
  for (const name of [
    'maxRequestsPerSecond',
    'maxConcurrentRequests',
    'maxQueuedRequests',
  ] as const) {
    if (!Number.isSafeInteger(options[name]) || options[name] < 0) {
      throw new TypeError(`${name} must be a non-negative integer`)
    }
  }
  // A larger delay makes setTimeout fire at once.
  if (
    !Number.isSafeInteger(options.maxQueueMs) ||
    options.maxQueueMs < 0 ||
    options.maxQueueMs > TIMEOUT_MAX
  ) {
    throw new TypeError(
      `maxQueueMs must be an integer from 0 to ${TIMEOUT_MAX}`,
    )
  }

  if (
    options.maxRequestsPerSecond === 0 &&
    options.maxConcurrentRequests === 0
  ) {
    return undefined
  }

  const limiter = new RequestLimiter(options)

  return (dispatch) => (opts, handler) => {
    limiter.acquire().then(
      (release) => {
        try {
          if (isStreamedBody(opts.body)) {
            // Whoever writes the body as it arrives would decide how long the
            // slot is kept.
            release()
            dispatch(opts, handler)
          } else {
            dispatch(opts, releasingHandler(handler, release))
          }
        } catch (err) {
          release()
          failNeverSent(
            handler,
            err instanceof Error ? err : new Error('Dispatch failed'),
          )
        }
      },
      (cause: unknown) => {
        failNeverSent(
          handler,
          cause instanceof Error ? cause : new Error('Request limiter failed'),
        )
      },
    )
    return true
  }
}

/** Whether a request body is still to arrive, not already in memory. */
function isStreamedBody(body: unknown): boolean {
  return (
    body != null &&
    typeof body !== 'string' &&
    !(body instanceof Uint8Array) &&
    !(body instanceof FormData)
  )
}

/**
 * The handler with the release of the slot added to every way the request can
 * end. Every method calls the wrapped handler's, with that handler as `this`,
 * as undici handlers keep their state on themselves.
 */
function releasingHandler(
  handler: DispatchControllerHandler,
  release: () => void,
): DispatchControllerHandler {
  return {
    onRequestStart: (controller, context) =>
      handler.onRequestStart?.(controller, context),
    onRequestUpgrade: (controller, ...args) => {
      release()
      return handler.onRequestUpgrade?.(controller, ...args)
    },
    onResponseStart: (controller, statusCode, ...args) => {
      // Not at the end of the body: a consumer that stopped reading it would
      // keep the slot.
      release()
      return handler.onResponseStart?.(controller, statusCode, ...args)
    },
    onResponseData: (controller, chunk) =>
      handler.onResponseData?.(controller, chunk),
    onResponseEnd: (controller, trailers) => {
      release()
      return handler.onResponseEnd?.(controller, trailers)
    },
    onResponseError: (controller, error) => {
      release()
      return handler.onResponseError?.(controller, error)
    },
    onResponseStarted: () => handler.onResponseStarted?.(),
    onBodySent: (chunk) => handler.onBodySent?.(chunk),
    onRequestSent: () => handler.onRequestSent?.(),
  }
}

/** Fails a request that was never dispatched. */
function failNeverSent(handler: DispatchControllerHandler, error: Error): void {
  // An aborted controller, so that a retry interceptor around this one does
  // not retry the request. There is nothing to pause, resume or abort.
  handler.onResponseError?.(
    {
      aborted: true,
      paused: false,
      reason: error,
      abort: () => {},
      pause: () => {},
      resume: () => {},
    },
    error,
  )
}
