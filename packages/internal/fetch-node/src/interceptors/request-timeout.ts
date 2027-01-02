import { TIMEOUT_MAX } from '../constants.js'
import type {
  DispatchController,
  DispatchInterceptor,
} from './dispatch-handler.js'

export class RequestTimeoutError extends Error {
  readonly code = 'ERR_REQUEST_TIMEOUT'

  constructor() {
    super('The request was not sent in time')
    this.name = 'RequestTimeoutError'
  }
}

/**
 * An undici interceptor that aborts a request whose response has not started
 * `timeoutMs` after it was dispatched, with a {@link RequestTimeoutError}.
 *
 * undici's `headersTimeout` does not run while a request body is being
 * written, so a peer that writes it slowly (such as the client of a proxy)
 * could otherwise keep the request open, and its slot in a limiter, for as long
 * as it wants. The end of the request body is not observable from an
 * interceptor on every undici major: the response start stands in for it.
 */
export function requestTimeoutInterceptor(
  timeoutMs: number,
): DispatchInterceptor {
  // A larger delay makes setTimeout fire at once.
  if (
    !Number.isFinite(timeoutMs) ||
    timeoutMs <= 0 ||
    timeoutMs > TIMEOUT_MAX
  ) {
    throw new TypeError(
      `requestTimeoutInterceptor expects a finite number between 0 and ${TIMEOUT_MAX}`,
    )
  }

  return (dispatch) => (opts, handler) => {
    let controller: DispatchController | undefined
    let error: RequestTimeoutError | undefined

    const timer = setTimeout(() => {
      error = new RequestTimeoutError()
      // Before the request started, there is nothing to abort yet.
      if (controller && !controller.aborted) controller.abort(error)
    }, timeoutMs)
    const done = () => clearTimeout(timer)

    try {
      return dispatch(opts, {
        onRequestStart: (c, context) => {
          controller = c
          handler.onRequestStart?.(c, context)
          if (error && !c.aborted) c.abort(error)
        },
        onRequestUpgrade: (c, ...args) => {
          done()
          return handler.onRequestUpgrade?.(c, ...args)
        },
        onResponseStart: (c, ...args) => {
          done()
          return handler.onResponseStart?.(c, ...args)
        },
        onResponseData: (c, chunk) => handler.onResponseData?.(c, chunk),
        onResponseEnd: (c, trailers) => {
          done()
          return handler.onResponseEnd?.(c, trailers)
        },
        onResponseError: (c, err) => {
          done()
          return handler.onResponseError?.(c, err)
        },
        onResponseStarted: () => handler.onResponseStarted?.(),
        onBodySent: (chunk) => handler.onBodySent?.(chunk),
        onRequestSent: () => handler.onRequestSent?.(),
      })
    } catch (err) {
      done()
      throw err
    }
  }
}
