import type { Dispatcher } from 'undici_v8'

/**
 * The view of undici's dispatch API that the interceptors of this package are
 * written against: the controller handler API of undici 7+, on every Node.js
 * release. On Node.js 22, whose undici 6 uses an older handler API,
 * `buildSafeDispatcher()` translates between the two (see
 * `legacy-handler.ts`).
 *
 * @note Derived from the types of undici 8, rather than used as they are, to
 * correct two of them:
 * - {@link DispatchControllerHandler.onResponseError}: undici types its
 *   controller as always present, but calls it with `null` for a request that
 *   a pool fails before dispatching it (`lib/dispatcher/pool-base.js`), and
 *   with `undefined` for one that fails before it starts, such as on a failed
 *   connection (`lib/core/request.js`). The correction makes every
 *   interceptor handle a missing controller.
 * - {@link DispatchOptions.body}: undici types no async iterable body, but
 *   `fetch()` dispatches its request bodies as one.
 */
export type DispatchOptions = Omit<Dispatcher.DispatchOptions, 'body'> & {
  body?: Dispatcher.DispatchOptions['body'] | AsyncIterable<Uint8Array | string>
}
export type Dispatch = (
  opts: DispatchOptions,
  handler: DispatchControllerHandler,
) => boolean
export type DispatchInterceptor = (dispatch: Dispatch) => Dispatch

/** The controller of a request, in the handler API of undici 7+. */
export type DispatchController = Dispatcher.DispatchController

/**
 * The handler API of undici 7+. Every method is optional, and undici calls it
 * with the handler as `this`: a wrapper must call the wrapped handler's
 * methods on that handler.
 */
export type DispatchControllerHandler = Omit<
  Dispatcher.DispatchHandler,
  'onResponseError'
> & {
  onResponseError?(
    controller: DispatchController | null | undefined,
    error: Error,
  ): void
}
