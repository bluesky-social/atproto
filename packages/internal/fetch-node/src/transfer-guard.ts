export type TransferRate = {
  /** The average rate, in bytes per second, a transfer must sustain. */
  bytesPerSecond: number

  /**
   * The longest a transfer may go without progress, in milliseconds. It also
   * caps the time a burst faster than {@link bytesPerSecond} earns, so a peer
   * cannot bank a fast start to stall later.
   */
  maxStall: number
}

export type TransferGuardOptions = {
  /**
   * Maximum time, in milliseconds, between the end of the request upload and
   * the final (non-1xx) response headers. Unlike undici's `headersTimeout`, no
   * activity of the peer, 1xx responses included, extends it.
   */
  headersDeadline?: number | false

  /** Maximum number of 1xx responses a request may receive. */
  maxInformationalResponses?: number | false

  /**
   * Minimum rate of the request upload and of the response body. Only the
   * time spent waiting on the peer counts: neither a request body source that
   * is slow to produce, nor a response body its consumer has paused, is held
   * against it.
   *
   * @note An upload is only metered when its body is an async iterable, as the
   * ones `fetch()` dispatches are. A Node.js `Readable` body is written by
   * undici's own stream path, which this guard does not observe.
   */
  minTransferRate?: TransferRate | false

  /**
   * Maximum size, in bytes, of a response body as received, before any
   * content-encoding is decoded.
   */
  maxResponseSize?: number | false

  /**
   * Maximum time, in milliseconds, the consumer of a response body may keep it
   * paused. This bounds how long a body that is never read (nor cancelled)
   * holds its connection open.
   */
  maxResponsePause?: number | false
}

export type TransferGuardErrorCode =
  | 'HEADERS_DEADLINE_EXCEEDED'
  | 'TOO_MANY_INFORMATIONAL_RESPONSES'
  | 'TRANSFER_TOO_SLOW'
  | 'RESPONSE_TOO_LARGE'
  | 'RESPONSE_PAUSED_TOO_LONG'

export class TransferGuardError extends Error {
  name = 'TransferGuardError'

  readonly code: TransferGuardErrorCode

  constructor(code: TransferGuardErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

/**
 * The undici 6/7/8 dispatch APIs are structurally incompatible as a union, so
 * the interceptor is expressed against this narrow view of them. Only the
 * fields it reads are described.
 */
type DispatchOptions = { body?: unknown }
type Dispatch<O, H> = (opts: O, handler: H) => boolean

type AbortFn = (reason: Error) => void

/** The undici 7+ handler API, which undici 7 also hands to interceptors. */
interface Controller {
  abort(reason: Error): void
  pause(): void
  resume(): void
  readonly paused: boolean
  readonly aborted: boolean
  readonly reason: Error | null
  readonly rawHeaders?: unknown
  readonly rawTrailers?: unknown
}

type ControllerHandler = {
  onRequestStart?(controller: Controller, context: unknown): void
  onRequestUpgrade?(controller: Controller, ...args: unknown[]): void
  onResponseStart?(
    controller: Controller,
    statusCode: number,
    ...args: unknown[]
  ): void
  onResponseData?(controller: Controller, chunk: Uint8Array): void
  onResponseEnd?(controller: Controller, trailers: unknown): void
  onResponseError?(controller: Controller | undefined, err: Error): void
  onBodySent?(chunk: unknown): void
  onRequestSent?(): void
}

/** The undici 6 handler API. */
type LegacyHandler = {
  onConnect?(abort: AbortFn, context?: unknown): void
  onError?(err: Error): void
  onUpgrade?(...args: unknown[]): void
  onResponseStarted?(): void
  onHeaders?(
    statusCode: number,
    headers: unknown,
    resume: () => void,
    statusText?: string,
  ): boolean | void
  onData?(chunk: Uint8Array): boolean | void
  onComplete?(trailers: unknown): void
  onBodySent?(chunk: unknown): void
  onRequestSent?(): void
}

/**
 * The {@link TransferGuardOptions} a dispatcher applies unless told otherwise.
 * Setting one to `false` disables that guard.
 */
export const DEFAULT_TRANSFER_GUARD_OPTIONS = {
  headersDeadline: 30e3,
  maxInformationalResponses: 10,
  minTransferRate: { bytesPerSecond: 1024, maxStall: 10e3 },
  maxResponseSize: false,
  maxResponsePause: false,
} as const satisfies Required<TransferGuardOptions>

function isFalse(value: unknown): value is false {
  return value === false
}

function withDefaults<T>(
  inputOptions: Partial<T>,
  defaultOptions: Required<T>,
): Required<T> {
  const options: Required<T> = { ...defaultOptions }
  for (const key of Object.keys(defaultOptions) as (keyof T)[]) {
    const value = inputOptions[key]
    if (value !== undefined) options[key] = value
  }
  return options
}

/**
 * Throws a {@link TypeError} unless every guard is either disabled (`false`)
 * or set to a value it can enforce.
 */
function validateOptions(options: Required<TransferGuardOptions>): void {
  const { minTransferRate } = options

  checkDuration('headersDeadline', options.headersDeadline)
  checkCount('maxInformationalResponses', options.maxInformationalResponses)
  checkCount('maxResponseSize', options.maxResponseSize)
  checkDuration('maxResponsePause', options.maxResponsePause)

  if (minTransferRate !== false) {
    if (typeof minTransferRate !== 'object' || minTransferRate === null) {
      throw new TypeError(
        'minTransferRate must be false or an object with bytesPerSecond and maxStall',
      )
    }
    checkPositive(
      'minTransferRate.bytesPerSecond',
      minTransferRate.bytesPerSecond,
    )
    checkPositive('minTransferRate.maxStall', minTransferRate.maxStall)
  }
}

function checkDuration(name: string, value: number | false): void {
  if (value !== false) checkPositive(name, value)
}

function checkPositive(name: string, value: unknown): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${name} must be a finite positive number`)
  }
}

function checkCount(name: string, value: number | false): void {
  if (value !== false && (!Number.isSafeInteger(value) || value < 0)) {
    throw new TypeError(`${name} must be false or a non-negative integer`)
  }
}

/**
 * An undici dispatcher interceptor that bounds how long a peer can keep a
 * request, and so its connection, open. undici's `headersTimeout` and
 * `bodyTimeout` are refreshed by every 1xx response and every body chunk, so
 * they leave a peer that drips one before each expires free to hold the
 * request indefinitely.
 */
export function transferGuardInterceptor(opts: TransferGuardOptions) {
  const options = withDefaults(opts, DEFAULT_TRANSFER_GUARD_OPTIONS)
  validateOptions(options)
  if (Object.values(options).every(isFalse)) {
    return undefined
  }

  return <O extends DispatchOptions, H extends object>(
      dispatch: Dispatch<O, H>,
    ): Dispatch<O, H> =>
    (opts, handler) => {
      const guard = new TransferGuard(options)
      const body = guard.wrapBody(opts.body)
      return dispatch(
        body === opts.body ? opts : { ...opts, body },
        ('onRequestStart' in handler
          ? guard.wrapHandler(handler as ControllerHandler)
          : guard.wrapLegacyHandler(handler as LegacyHandler)) as H,
      )
    }
}

class TransferGuard {
  readonly #options: TransferGuardOptions

  #abort?: AbortFn
  #done = false
  #uploading = false

  /** The error the guard failed the request with, if it did. */
  #failure?: Error
  #errorDelivered = false
  #deliverError?: (err: Error) => void

  #controller?: Controller
  #wrappedController?: Controller

  #headersReceived = false
  #headersTimer?: NodeJS.Timeout
  #informationalResponses = 0

  readonly #upload?: TransferMeter
  readonly #download?: TransferMeter
  #downloaded = 0

  #paused = false
  #pauseTimer?: NodeJS.Timeout

  constructor(options: TransferGuardOptions) {
    this.#options = options

    const { minTransferRate } = options
    if (minTransferRate) {
      const onStall = () =>
        this.#fail(
          new TransferGuardError(
            'TRANSFER_TOO_SLOW',
            `Transfer slower than ${minTransferRate.bytesPerSecond} bytes/s`,
          ),
        )
      this.#upload = new TransferMeter(minTransferRate, onStall)
      this.#download = new TransferMeter(minTransferRate, onStall)
    }
  }

  wrapBody(body: unknown): unknown {
    // @NOTE Only bodies undici writes through its async iterable path are
    // wrapped: it pulls the next chunk once the previous one is written and
    // drained, so the time spent between handing a chunk over and the next
    // pull is the time the peer takes to read it. Buffers and strings are
    // iterable too, but written whole; streams take another path.
    if (
      body == null ||
      typeof body !== 'object' ||
      !(Symbol.asyncIterator in body) ||
      isNodeStream(body) ||
      (!this.#upload && !isEnabled(this.#options.headersDeadline))
    ) {
      return body
    }

    this.#uploading = true

    const iterable = body as AsyncIterable<Uint8Array | string>
    const upload = this.#upload
    const onRequestSent = () => this.#onRequestSent()

    return (async function* () {
      try {
        for await (const chunk of iterable) {
          upload?.credit(byteLength(chunk))
          upload?.resume()
          yield chunk
          upload?.settle()
          upload?.pause()
        }
        onRequestSent()
      } finally {
        upload?.stop()
      }
    })()
  }

  wrapHandler(handler: ControllerHandler): ControllerHandler {
    // @NOTE undici reports an error that precedes the request's start (e.g. a
    // failed connection) with no controller.
    const onResponseError = (controller: Controller | undefined, err: Error) =>
      handler.onResponseError?.(
        controller && this.#wrapController(controller),
        err,
      )
    this.#deliverError = (err) => onResponseError(this.#controller, err)

    const wrapped: ControllerHandler = {
      onRequestStart: (controller, context) => {
        this.#onRequestStart((reason) => controller.abort(reason))
        handler.onRequestStart?.(this.#wrapController(controller), context)
      },
      onResponseStart: (controller, statusCode, ...args) => {
        this.#onResponseStart(statusCode)
        handler.onResponseStart?.(
          this.#wrapController(controller),
          statusCode,
          ...args,
        )
      },
      onResponseData: (controller, chunk) => {
        if (this.#onResponseData(chunk)) {
          handler.onResponseData?.(this.#wrapController(controller), chunk)
        } else {
          controller.pause()
        }
      },
      onResponseEnd: (controller, trailers) => {
        this.#cleanup()
        if (this.#failure) return
        handler.onResponseEnd?.(this.#wrapController(controller), trailers)
      },
      onResponseError: (controller, err) => {
        this.#cleanup()
        this.#onError(err, (e) => onResponseError(controller, e))
      },
    }

    if (handler.onRequestUpgrade) {
      wrapped.onRequestUpgrade = (controller, ...args) => {
        this.#cleanup()
        handler.onRequestUpgrade!(this.#wrapController(controller), ...args)
      }
    }
    if (handler.onBodySent) {
      wrapped.onBodySent = (chunk) => handler.onBodySent!(chunk)
    }
    if (handler.onRequestSent) {
      wrapped.onRequestSent = () => handler.onRequestSent!()
    }

    return wrapped
  }

  wrapLegacyHandler(handler: LegacyHandler): LegacyHandler {
    this.#deliverError = (err) => {
      if (!handler.onError) throw err
      handler.onError(err)
    }

    const wrapped: LegacyHandler = {
      onConnect: (abort, context) => {
        this.#onRequestStart(abort)
        handler.onConnect?.(abort, context)
      },
      onHeaders: (statusCode, headers, resume, statusText) => {
        this.#onResponseStart(statusCode)
        const proceed = handler.onHeaders?.(
          statusCode,
          headers,
          () => {
            this.#onResume()
            resume()
          },
          statusText,
        )
        if (proceed === false) this.#onPause()
        return proceed
      },
      onData: (chunk) => {
        if (!this.#onResponseData(chunk)) return false
        const proceed = handler.onData?.(chunk)
        if (proceed === false) this.#onPause()
        return proceed
      },
      onComplete: (trailers) => {
        this.#cleanup()
        if (this.#failure) return
        handler.onComplete?.(trailers)
      },
      onError: (err) => {
        this.#cleanup()
        this.#onError(err)
      },
    }

    if (handler.onUpgrade) {
      wrapped.onUpgrade = (...args) => {
        this.#cleanup()
        handler.onUpgrade!(...args)
      }
    }
    if (handler.onResponseStarted) {
      wrapped.onResponseStarted = () => handler.onResponseStarted!()
    }
    if (handler.onBodySent) {
      wrapped.onBodySent = (chunk) => handler.onBodySent!(chunk)
    }
    if (handler.onRequestSent) {
      wrapped.onRequestSent = () => handler.onRequestSent!()
    }

    return wrapped
  }

  /**
   * The controller handed downstream, through which the guard learns when the
   * response body is paused and resumed.
   */
  #wrapController(controller: Controller): Controller {
    if (this.#controller === controller) return this.#wrappedController!

    const onPause = () => this.#onPause()
    const onResume = () => this.#onResume()

    this.#controller = controller
    this.#wrappedController = {
      abort: (reason) => controller.abort(reason),
      pause() {
        controller.pause()
        onPause()
      },
      resume() {
        onResume()
        controller.resume()
      },
      get paused() {
        return controller.paused
      },
      get aborted() {
        return controller.aborted
      },
      get reason() {
        return controller.reason
      },
      get rawHeaders() {
        return controller.rawHeaders
      },
      get rawTrailers() {
        return controller.rawTrailers
      },
    }
    return this.#wrappedController
  }

  #onRequestStart(abort: AbortFn) {
    this.#abort = abort
    // @NOTE A wrapped body starts the deadline once it is fully uploaded.
    if (!this.#uploading) this.#onRequestSent()
  }

  #onRequestSent() {
    this.#uploading = false
    const { headersDeadline } = this.#options
    if (
      !isEnabled(headersDeadline) ||
      this.#headersReceived ||
      this.#headersTimer ||
      this.#done
    ) {
      return
    }

    this.#headersTimer = setTimeout(() => {
      this.#fail(
        new TransferGuardError(
          'HEADERS_DEADLINE_EXCEEDED',
          `Response headers not received within ${headersDeadline}ms`,
        ),
      )
    }, headersDeadline).unref()
  }

  /**
   * Throws, rather than aborting, to reject from within a handler callback:
   * undici aborts the request with whatever one of them throws.
   */
  #onResponseStart(statusCode: number) {
    if (statusCode < 200) {
      const max = this.#options.maxInformationalResponses
      if (isEnabled(max) && ++this.#informationalResponses > max) {
        this.#cleanup()
        throw new TransferGuardError(
          'TOO_MANY_INFORMATIONAL_RESPONSES',
          `More than ${max} informational (1xx) responses received`,
        )
      }
      return
    }

    this.#headersReceived = true
    clearTimeout(this.#headersTimer)
    this.#download?.resume()
  }

  /** Whether to pass the chunk on downstream. */
  #onResponseData(chunk: Uint8Array): boolean {
    if (this.#failure) return false

    this.#downloaded += chunk.byteLength

    const max = this.#options.maxResponseSize
    if (isEnabled(max) && this.#downloaded > max) {
      this.#fail(
        new TransferGuardError(
          'RESPONSE_TOO_LARGE',
          `Response body larger than ${max} bytes`,
        ),
      )
      return false
    }

    this.#download?.credit(chunk.byteLength)
    this.#download?.settle()
    return true
  }

  #onPause() {
    if (this.#paused || this.#done) return
    this.#paused = true
    this.#download?.pause()

    const { maxResponsePause } = this.#options
    if (isEnabled(maxResponsePause)) {
      this.#pauseTimer = setTimeout(() => {
        this.#fail(
          new TransferGuardError(
            'RESPONSE_PAUSED_TOO_LONG',
            `Response body paused for more than ${maxResponsePause}ms`,
          ),
        )
      }, maxResponsePause).unref()
    }
  }

  #onResume() {
    if (!this.#paused || this.#done) return
    this.#paused = false
    clearTimeout(this.#pauseTimer)
    this.#pauseTimer = undefined
    if (this.#headersReceived) this.#download?.resume()
  }

  /**
   * Fails the request with `err`. Nothing the peer sends afterwards is passed
   * on downstream.
   *
   * @NOTE The abort is deferred, as the response may be failed from within a
   * handler callback, right after its headers: undici 6 and 7 `fetch()` lose
   * an error delivered before the response body consumer is set up, which
   * happens a few microtasks after the headers. A response that completes
   * meanwhile cannot be aborted anymore, so the error is delivered downstream
   * directly instead.
   */
  #fail(err: Error) {
    if (this.#done) return
    this.#failure = err
    this.#cleanup()
    setImmediate(() => {
      this.#abort?.(err)
      this.#onError(err)
    })
  }

  /** Passes an error on downstream, once, preferring the guard's own. */
  #onError(err: Error, deliver = this.#deliverError) {
    if (this.#errorDelivered) return
    this.#errorDelivered = true
    deliver?.(this.#failure ?? err)
  }

  #cleanup() {
    this.#done = true
    clearTimeout(this.#headersTimer)
    clearTimeout(this.#pauseTimer)
    this.#upload?.stop()
    this.#download?.stop()
  }
}

/**
 * Meters a transfer against a {@link TransferRate} as a leaky bucket: a budget
 * of time, starting at `maxStall`, drains while the meter runs, and each byte
 * transferred refills it by `1 / bytesPerSecond` seconds. The transfer stalls
 * once the budget is exhausted.
 */
class TransferMeter {
  readonly #msPerByte: number
  readonly #maxStall: number
  readonly #onStall: () => void

  #budget: number
  #since?: number
  #timer?: NodeJS.Timeout
  #stopped = false

  constructor({ bytesPerSecond, maxStall }: TransferRate, onStall: () => void) {
    this.#msPerByte = 1e3 / bytesPerSecond
    this.#maxStall = maxStall
    this.#budget = maxStall
    this.#onStall = onStall
  }

  /** Adds the time `bytes` may take at the minimum rate to the budget. */
  credit(bytes: number) {
    this.#budget += bytes * this.#msPerByte
  }

  /** Caps the budget once the credited bytes have been transferred. */
  settle() {
    this.#sync()
    if (this.#budget > this.#maxStall) this.#budget = this.#maxStall
  }

  resume() {
    if (this.#since != null || this.#stopped) return
    this.#since = performance.now()
    this.#arm()
  }

  pause() {
    if (this.#since == null) return
    this.#sync()
    this.#since = undefined
    clearTimeout(this.#timer)
    this.#timer = undefined
  }

  stop() {
    this.pause()
    this.#stopped = true
  }

  #sync() {
    if (this.#since == null) return
    const now = performance.now()
    this.#budget -= now - this.#since
    this.#since = now
  }

  // @NOTE Credits only ever extend the budget, so rather than re-arming on
  // each one, the timer fires at the earliest possible stall and re-arms for
  // what remains.
  #arm() {
    this.#timer = setTimeout(
      () => {
        this.#timer = undefined
        this.#sync()
        if (this.#since == null) return
        if (this.#budget > 0) {
          this.#arm()
        } else {
          this.stop()
          this.#onStall()
        }
      },
      Math.min(Math.ceil(Math.max(this.#budget, 0)), MAX_TIMEOUT),
    ).unref()
  }
}

const MAX_TIMEOUT = 2 ** 31 - 1

function isEnabled(value: number | false | undefined): value is number {
  return value !== false && value != null
}

/** Mirrors undici's own test for the bodies it writes as a stream. */
function isNodeStream(body: object): boolean {
  return (
    typeof (body as { pipe?: unknown }).pipe === 'function' &&
    typeof (body as { on?: unknown }).on === 'function'
  )
}

function byteLength(chunk: Uint8Array | string): number {
  return typeof chunk === 'string'
    ? Buffer.byteLength(chunk)
    : (chunk.byteLength ?? 0)
}
