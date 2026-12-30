import { cancelBody } from './cancel-body.js'
import { FetchRequestError } from './fetch-request.js'
import { type Fetch, type FetchContext, toRequestTransformer } from './fetch.js'
import { TransformedResponse } from './transformed-response.js'
import {
  buildAbortReason,
  getAbortReason,
  padLines,
  throwIfAborted,
} from './util.js'

type LogFn<Args extends unknown[]> = (...args: Args) => void | PromiseLike<void>

export function loggedFetch<C = FetchContext>({
  fetch = globalThis.fetch as Fetch<C>,
  logRequest = true as boolean | LogFn<[request: Request]>,
  logResponse = true as boolean | LogFn<[response: Response, request: Request]>,
  logError = true as boolean | LogFn<[error: unknown, request: Request]>,
}): Fetch<C> {
  const onRequest: undefined | LogFn<[request: Request]> =
    logRequest === true
      ? async (request) => {
          const requestMessage = await stringifyMessage(request.clone())
          console.info(
            `> ${request.method} ${request.url}\n${padLines(requestMessage, '  ')}`,
          )
        }
      : logRequest || undefined

  const onResponse: undefined | LogFn<[response: Response, request: Request]> =
    logResponse === true
      ? async (response) => {
          const responseMessage = await stringifyMessage(response.clone())
          console.info(
            `< HTTP/1.1 ${response.status} ${response.statusText}\n${padLines(responseMessage, '  ')}`,
          )
        }
      : logResponse || undefined

  const onError: undefined | LogFn<[error: unknown, request: Request]> =
    logError === true
      ? async (error) => {
          console.error(`< Error:`, error)
        }
      : logError || undefined

  if (!onRequest && !onResponse && !onError) return fetch

  return toRequestTransformer(async function (
    this: C,
    request,
  ): Promise<Response> {
    if (onRequest) await onRequest(request)

    try {
      const response = await fetch.call(this, request)

      if (onResponse) await onResponse(response, request)

      return response
    } catch (error) {
      if (onError) await onError(error, request)

      throw error
    }
  })
}

async function stringifyMessage(input: Body & { headers: Headers }) {
  try {
    const headers = stringifyHeaders(input.headers)
    const payload = await stringifyBody(input)
    return headers && payload ? `${headers}\n${payload}` : headers || payload
  } finally {
    void cancelBody(input, 'log')
  }
}

function stringifyHeaders(headers: Headers) {
  return Array.from(headers)
    .map(([name, value]) => `${name}: ${value}`)
    .join('\n')
}

async function stringifyBody(body: Body) {
  try {
    const blob = await body.blob()
    if (blob.type?.startsWith('text/')) {
      const text = await blob.text()
      return JSON.stringify(text)
    }

    if (/application\/(?:\w+\+)?json/.test(blob.type)) {
      const text = await blob.text()
      return text.includes('\n') ? JSON.stringify(JSON.parse(text)) : text
    }

    return `[Body size: ${blob.size}, type: ${JSON.stringify(blob.type)} ]`
  } catch {
    return '[Body could not be read]'
  }
}

export {
  /** @deprecated Use `createTimedFetch` instead */
  createTimedFetch as timedFetch,
}

export function createTimedFetch<C = FetchContext>(
  timeout = 60e3,
  fetch: Fetch<C> = globalThis.fetch,
): Fetch<C> {
  if (timeout === Infinity) return fetch
  if (!Number.isFinite(timeout) || timeout <= 0) {
    throw new TypeError('Timeout must be positive')
  }
  return async function (this: C, input, init): Promise<Response> {
    const inputSignal =
      init?.signal ?? (input instanceof Request ? input.signal : undefined)

    // The `abort` event does not fire for a signal that is already aborted, and
    // the `signal` passed to `fetch()` below replaces the request's own.
    throwIfAborted(inputSignal)

    const controller = new AbortController()
    const signal = controller.signal

    const onAbort = inputSignal
      ? () => controller.abort(getAbortReason(inputSignal))
      : undefined
    const onTimeout = () => {
      controller.abort(
        buildAbortReason(
          'The operation was aborted due to timeout',
          'TimeoutError',
        ),
      )
    }
    const cleanup = () => {
      clearTimeout(timer)
      if (onAbort) inputSignal?.removeEventListener('abort', onAbort)
    }

    const timer = setTimeout(onTimeout, timeout)
    if (typeof timer === 'object') timer.unref?.() // only on node
    if (onAbort) inputSignal?.addEventListener('abort', onAbort)

    signal.addEventListener('abort', cleanup)

    const response = await fetch.call(this, input, { ...init, signal })

    // React Native can't wrap the body (see TransformedResponse.canWrap): the
    // timeout only bounds the wait for the response there.
    if (!TransformedResponse.canWrap(response)) {
      cleanup()
      return response
    } else {
      // Cleanup the timer & event listeners when the body stream is closed
      const transform = new TransformStream({ flush: cleanup })
      return new TransformedResponse(response, transform)
    }
  }
}

/**
 * Wraps a fetch function to bind it to a specific context, and wrap any thrown
 * errors into a FetchRequestError.
 *
 * @example
 *
 * ```ts
 * class MyClient {
 *   constructor(private fetch = globalThis.fetch) {}
 *
 *   async get(url: string) {
 *     // This will generate an error, because the context used is not a
 *     // FetchContext (it's a MyClient instance).
 *     return this.fetch(url)
 *   }
 * }
 * ```
 *
 * @example
 *
 * ```ts
 * class MyClient {
 *   private fetch: Fetch<unknown>
 *
 *   constructor(fetch = globalThis.fetch) {
 *     this.fetch = bindFetch(fetch)
 *   }
 *
 *   async get(url: string) {
 *     return this.fetch(url) // no more error
 *   }
 * }
 * ```
 */
export function bindFetch<C = FetchContext>(
  fetch: (
    this: C,
    request: Request,
  ) => Response | PromiseLike<Response> = globalThis.fetch,
  context: C = globalThis as C,
): Fetch<any> {
  return toRequestTransformer(async (request) => {
    try {
      return await fetch.call(context, request)
    } catch (err) {
      throw FetchRequestError.from(request, err)
    }
  })
}
