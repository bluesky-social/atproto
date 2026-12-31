import { tracingChannel } from 'node:diagnostics_channel'

/**
 * The tracing channel on which {@link untrustedDestinationInterceptor} traces
 * the dispatches of the requests sent to a destination users chose.
 */
export const UNTRUSTED_DESTINATION_CHANNEL =
  '@atproto-labs/fetch-node:untrusted-destination'

export type UntrustedDestinationMessage = {
  /** The origin dispatched to */
  origin?: string | URL
}

const untrustedDestinationChannel = tracingChannel<
  unknown,
  UntrustedDestinationMessage
>(UNTRUSTED_DESTINATION_CHANNEL)

/**
 * An undici dispatcher interceptor that reports the requests it dispatches as
 * sent to a destination users chose (a host named in a DID document, an OAuth
 * `client_id`, a handle, …) rather than the operator.
 *
 * It traces each dispatch on {@link UNTRUSTED_DESTINATION_CHANNEL} with
 * `traceSync()`. undici creates a request, and publishes it on
 * `undici:request:create`, synchronously within `dispatch()`, so the requests
 * created between the `start` and `end` events of a dispatch are those it
 * sends.
 *
 * Compose it innermost (first in `compose()`), so that the requests other
 * interceptors dispatch again later (retries, redirects) are traced too.
 *
 * @note A dispatcher that queues dispatches (a `Pool` with a `connections`
 * limit) creates the requests it queues outside of the traced call.
 */
export function untrustedDestinationInterceptor<
  O extends { origin?: string | URL },
  H,
>(
  dispatch: (opts: O, handler: H) => boolean,
): (opts: O, handler: H) => boolean {
  return (opts, handler) =>
    untrustedDestinationChannel.hasSubscribers
      ? untrustedDestinationChannel.traceSync(
          dispatch,
          { origin: opts.origin },
          undefined,
          opts,
          handler,
        )
      : dispatch(opts, handler)
}
