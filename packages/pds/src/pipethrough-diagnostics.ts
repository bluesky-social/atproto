import { channel } from 'node:diagnostics_channel'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Readable } from 'node:stream'

// @NOTE The diagnostics channels on which pipethrough.ts reports the requests
// the PDS proxies to upstream services, for the ProxyInstrumentation (see
// ./proxy-instrumentation.ts) to subscribe to. This module must not import
// anything else: the telemetry module loads it before the modules it
// instruments.
//
// @see {@link https://nodejs.org/api/diagnostics_channel.html}

/**
 * Whether the PDS proxies a request from the xrpc-server catchall, or from the
 * handler of one of its methods (`pipethrough()`).
 */
export type ProxyRoute = 'catchall' | 'handler'

/**
 * A request the PDS proxies: the same object is published on each channel, as
 * the proxying progresses.
 */
export type ProxyMessage = {
  req: IncomingMessage
  res: ServerResponse
  route: ProxyRoute
  /** The DID of the upstream service */
  did: string
  /** The id of the upstream service in the DID document (e.g. `bsky_appview`) */
  serviceId: string
  /** The status of the upstream response, once its headers arrived */
  statusCode?: number
  /**
   * The body of the upstream response, once its headers arrived, from the
   * handler of a method, which reads it. The catchall writes it to `res`.
   */
  body?: Readable
  /** What the request failed with, before the upstream response headers */
  error?: unknown
  /**
   * Whether the PDS's own limit on the requests to the upstream service turned
   * the request away (it was never sent)
   */
  limited?: boolean
}

/** Published right before the request is sent to the upstream service. */
export const PROXY_DISPATCH_CHANNEL = '@atproto/pds:proxy:dispatch'
/** Published once the upstream response headers arrived. */
export const PROXY_RESPONSE_CHANNEL = '@atproto/pds:proxy:response'
/** Published when the request failed before the upstream response headers. */
export const PROXY_ERROR_CHANNEL = '@atproto/pds:proxy:error'

export const proxyDispatchChannel = channel(PROXY_DISPATCH_CHANNEL)
export const proxyResponseChannel = channel(PROXY_RESPONSE_CHANNEL)
export const proxyErrorChannel = channel(PROXY_ERROR_CHANNEL)
