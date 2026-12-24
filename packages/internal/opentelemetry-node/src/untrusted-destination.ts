import {
  type TracingChannelSubscribers,
  tracingChannel,
} from 'node:diagnostics_channel'
import type { Attributes, Span } from '@opentelemetry/api'
import { ATTR_SERVER_ADDRESS } from './conventions.js'

/**
 * The `server.address` of the requests sent to an untrusted destination on
 * `http.client.request.duration`, which then has no `server.port` (see
 * `buildViews()`).
 */
export const OTHER_SERVER_ADDRESS = '_OTHER'

// @NOTE The tracing channel of "@atproto-labs/fetch-node" (see its
// UNTRUSTED_DESTINATION_CHANNEL), named locally like the channels of the other
// packages this one instruments.
const UNTRUSTED_DESTINATION_CHANNEL =
  '@atproto-labs/fetch-node:untrusted-destination'

// @NOTE Shared: the undici instrumentation copies the attributes it is given
const UNTRUSTED_DESTINATION_ATTRIBUTES = Object.freeze({
  [ATTR_SERVER_ADDRESS]: OTHER_SERVER_ADDRESS,
} as const satisfies Attributes)
const NO_ATTRIBUTES = Object.freeze({} as const satisfies Attributes)

export type UntrustedDestinationHooks = Disposable & {
  startSpanHook(): Attributes
  requestHook(span: Span, request: { origin: string }): void
}

/**
 * Hooks of the undici instrumentation that keep the hosts users choose (named
 * in a DID document, an OAuth `client_id`, a handle, …) out of
 * `http.client.request.duration`: the requests that `@atproto-labs/fetch-node`
 * reports as sent to an untrusted destination get {@link OTHER_SERVER_ADDRESS}
 * as `server.address`, and only their span gets their host.
 *
 * @note undici creates each request synchronously within the dispatch that
 * `@atproto-labs/fetch-node` traces, so the requests created while a traced
 * dispatch runs are those it reports. Subscribes to its tracing channel until
 * disposed.
 */
export function createUntrustedDestinationHooks(): UntrustedDestinationHooks {
  const channel = tracingChannel(UNTRUSTED_DESTINATION_CHANNEL)

  /** The traced dispatches running (one may dispatch another) */
  let depth = 0
  const subscribers: TracingChannelSubscribers<object> = {
    start: () => {
      depth++
    },
    end: () => {
      depth--
    },
    asyncStart: () => {},
    asyncEnd: () => {},
    error: () => {},
  }
  channel.subscribe(subscribers)

  return {
    // @NOTE The undici instrumentation merges the attributes this returns into
    // those it starts the span with, and later records the metric from those
    // same attributes, not from the span. Its documentation does not say so:
    // untrusted-destination.test.ts checks the metric end to end. The metric
    // only copies a few standard keys from them (`server.address` among them),
    // so a marker attribute of our own would not reach it.
    startSpanHook: () =>
      depth > 0 ? UNTRUSTED_DESTINATION_ATTRIBUTES : NO_ATTRIBUTES,
    // Runs once the span started, with the request startSpanHook() saw. What
    // it sets on the span does not reach the metric.
    requestHook: (span, request) => {
      if (depth > 0) {
        span.setAttribute(ATTR_SERVER_ADDRESS, new URL(request.origin).hostname)
      }
    },
    [Symbol.dispose]: () => {
      channel.unsubscribe(subscribers)
    },
  }
}
