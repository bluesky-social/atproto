import type { Duplex } from 'node:stream'
import type {
  DispatchController,
  DispatchControllerHandler,
  DispatchInterceptor,
  DispatchOptions,
} from './dispatch-handler.js'

// Adapted from undici 7's `WrapHandler` and `UnwrapHandler` (MIT), which
// bridge the same two handler APIs inside undici 7.

/** The handler API of undici 6. */
export type DispatchLegacyHandler = {
  onConnect?(abort: (reason: Error) => void, context?: unknown): void
  onUpgrade?(statusCode: number, rawHeaders: RawHeaders, socket: Duplex): void
  /** @returns `false` to pause the response until `resume()` is called. */
  onHeaders?(
    statusCode: number,
    rawHeaders: RawHeaders,
    resume: () => void,
    statusText?: string,
  ): boolean | void
  /** @returns `false` to pause the response. */
  onData?(chunk: Buffer): boolean | void
  onComplete?(rawTrailers: RawHeaders | null): void
  onError?(error: Error): void
  onResponseStarted?(): void
  onBodySent?(chunk: Buffer): void
  onRequestSent?(): void
}

type RawHeaders = Buffer[] | string[]

type LegacyDispatch = (
  opts: DispatchOptions,
  handler: DispatchLegacyHandler,
) => boolean
type LegacyDispatchInterceptor = (dispatch: LegacyDispatch) => LegacyDispatch

/**
 * Runs an interceptor written against the controller API of undici 7+ in an
 * undici 6 dispatcher, whose callers and dispatchers use the undici 6 handler
 * API.
 */
export function legacyInterceptor(
  interceptor: DispatchInterceptor,
): LegacyDispatchInterceptor
export function legacyInterceptor(
  interceptor?: DispatchInterceptor,
): LegacyDispatchInterceptor | undefined
export function legacyInterceptor(
  interceptor: DispatchInterceptor | undefined,
): LegacyDispatchInterceptor | undefined {
  if (!interceptor) return undefined
  return (dispatch) => {
    const next = interceptor((opts, handler) =>
      dispatch(opts, new ControllerToLegacyHandler(handler)),
    )
    return (opts, handler) => next(opts, new LegacyToControllerHandler(handler))
  }
}

class LegacyController implements DispatchController {
  #paused = false
  #aborted = false
  #reason: Error | null = null
  readonly #abort: (reason: Error) => void

  resumeLegacy: (() => void) | null = null
  rawHeaders: RawHeaders | null = null
  rawTrailers: RawHeaders | null = null

  constructor(abort: (reason: Error) => void) {
    this.#abort = abort
  }

  pause() {
    this.#paused = true
  }

  resume() {
    if (this.#paused) {
      this.#paused = false
      this.resumeLegacy?.()
    }
  }

  abort(reason: Error) {
    if (!this.#aborted) {
      this.#aborted = true
      this.#reason = reason
      this.#abort(reason)
    }
  }

  get paused() {
    return this.#paused
  }

  get aborted() {
    return this.#aborted
  }

  get reason() {
    return this.#reason
  }
}

/** Drives a controller API handler from undici 6, which calls the old API. */
class ControllerToLegacyHandler implements DispatchLegacyHandler {
  readonly #handler: DispatchControllerHandler
  #controller?: LegacyController

  constructor(handler: DispatchControllerHandler) {
    this.#handler = handler
  }

  onConnect(abort: (reason: Error) => void, context?: unknown) {
    this.#controller = new LegacyController(abort)
    this.#handler.onRequestStart?.(this.#controller, context)
  }

  onUpgrade(statusCode: number, rawHeaders: RawHeaders, socket: Duplex) {
    const controller = this.#controller!
    controller.rawHeaders = rawHeaders
    this.#handler.onRequestUpgrade?.(
      controller,
      statusCode,
      parseHeaders(rawHeaders),
      socket,
    )
  }

  onHeaders(
    statusCode: number,
    rawHeaders: RawHeaders,
    resume: () => void,
    statusText?: string,
  ) {
    const controller = this.#controller!
    controller.resumeLegacy = resume
    controller.rawHeaders = rawHeaders
    this.#handler.onResponseStart?.(
      controller,
      statusCode,
      parseHeaders(rawHeaders),
      statusText,
    )
    return !controller.paused
  }

  onData(chunk: Buffer) {
    const controller = this.#controller!
    this.#handler.onResponseData?.(controller, chunk)
    return !controller.paused
  }

  onComplete(rawTrailers: RawHeaders | null) {
    const controller = this.#controller!
    controller.rawTrailers = rawTrailers
    this.#handler.onResponseEnd?.(controller, parseHeaders(rawTrailers ?? []))
  }

  onError(error: Error) {
    if (!this.#handler.onResponseError) throw error
    // No controller for an error before the request started.
    this.#handler.onResponseError(this.#controller, error)
  }

  onResponseStarted() {
    this.#handler.onResponseStarted?.()
  }

  onBodySent(chunk: Buffer) {
    this.#handler.onBodySent?.(chunk)
  }

  onRequestSent() {
    this.#handler.onRequestSent?.()
  }
}

/** Drives an undici 6 handler from the controller API. */
class LegacyToControllerHandler implements DispatchControllerHandler {
  readonly #handler: DispatchLegacyHandler

  constructor(handler: DispatchLegacyHandler) {
    this.#handler = handler
  }

  onRequestStart(controller: DispatchController, context: unknown) {
    this.#handler.onConnect?.((reason) => controller.abort(reason), context)
  }

  onRequestUpgrade(
    _controller: DispatchController,
    statusCode: unknown,
    headers: unknown,
    socket: Duplex,
  ) {
    this.#handler.onUpgrade?.(
      statusCode as number,
      toRawHeaders(headers as ParsedHeaders),
      socket,
    )
  }

  onResponseStart(
    controller: DispatchController,
    statusCode: number,
    headers: unknown,
    statusText: unknown,
  ) {
    const proceed = this.#handler.onHeaders?.(
      statusCode,
      toRawHeaders(headers as ParsedHeaders),
      () => controller.resume(),
      statusText as string | undefined,
    )
    if (proceed === false) controller.pause()
  }

  onResponseData(controller: DispatchController, chunk: Buffer) {
    if (this.#handler.onData?.(chunk) === false) controller.pause()
  }

  onResponseEnd(_controller: DispatchController, trailers: unknown) {
    this.#handler.onComplete?.(toRawHeaders(trailers as ParsedHeaders))
  }

  onResponseError(
    _controller: DispatchController | null | undefined,
    error: Error,
  ) {
    if (!this.#handler.onError) throw error
    this.#handler.onError(error)
  }

  onResponseStarted() {
    this.#handler.onResponseStarted?.()
  }

  onBodySent(chunk: Buffer) {
    this.#handler.onBodySent?.(chunk)
  }

  onRequestSent() {
    this.#handler.onRequestSent?.()
  }
}

type ParsedHeaders = Record<string, string | string[]> | null | undefined

/**
 * Header names in lower case, values decoded as latin1, repeated headers as
 * arrays. A null prototype keeps names such as `__proto__` plain keys.
 */
function parseHeaders(raw: RawHeaders): Record<string, string | string[]> {
  const headers: Record<string, string | string[]> = Object.create(null)
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const name = latin1(raw[i]).toLowerCase()
    // @NOTE An HTTP/2 response may hold an array of values for one name.
    const value: unknown = raw[i + 1]
    const values = Array.isArray(value)
      ? (value as (Buffer | string)[]).map(latin1)
      : [latin1(value as Buffer | string)]
    const existing = headers[name]
    if (existing === undefined) {
      headers[name] = values.length === 1 ? values[0] : values
    } else if (typeof existing === 'string') {
      headers[name] = [existing, ...values]
    } else {
      existing.push(...values)
    }
  }
  return headers
}

function toRawHeaders(headers: ParsedHeaders): Buffer[] {
  const raw: Buffer[] = []
  for (const [name, value] of Object.entries(headers ?? {})) {
    for (const item of Array.isArray(value) ? value : [value]) {
      raw.push(Buffer.from(name, 'latin1'), Buffer.from(item, 'latin1'))
    }
  }
  return raw
}

function latin1(value: Buffer | string): string {
  return typeof value === 'string' ? value : value.toString('latin1')
}
