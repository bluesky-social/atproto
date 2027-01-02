import type { Duplex } from 'node:stream'
import type { Dispatcher } from 'undici'

// Adapted from undici 7's `UnwrapHandler` (MIT), which bridges the same two
// handler APIs inside undici 7.

/**
 * The handler API of undici 6 and 7, which the `fetch()` of Node.js 22 and 24
 * passes to its dispatcher. undici 8 no longer accepts it.
 */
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

/** Drives a legacy handler from the controller API of undici 8. */
export class LegacyToControllerHandler implements Dispatcher.DispatchHandler {
  readonly #handler: DispatchLegacyHandler

  constructor(handler: DispatchLegacyHandler) {
    this.#handler = handler
  }

  onRequestStart(controller: Dispatcher.DispatchController, context: unknown) {
    this.#handler.onConnect?.((reason) => controller.abort(reason), context)
  }

  onRequestUpgrade(
    _controller: Dispatcher.DispatchController,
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
    controller: Dispatcher.DispatchController,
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

  onResponseData(controller: Dispatcher.DispatchController, chunk: Buffer) {
    if (this.#handler.onData?.(chunk) === false) controller.pause()
  }

  onResponseEnd(_controller: Dispatcher.DispatchController, trailers: unknown) {
    this.#handler.onComplete?.(toRawHeaders(trailers as ParsedHeaders))
  }

  onResponseError(
    _controller: Dispatcher.DispatchController | null | undefined,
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

function toRawHeaders(headers: ParsedHeaders): Buffer[] {
  const raw: Buffer[] = []
  for (const [name, value] of Object.entries(headers ?? {})) {
    for (const item of Array.isArray(value) ? value : [value]) {
      raw.push(Buffer.from(name, 'latin1'), Buffer.from(item, 'latin1'))
    }
  }
  return raw
}
