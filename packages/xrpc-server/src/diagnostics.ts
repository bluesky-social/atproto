import {
  type TracingChannel,
  channel,
  tracingChannel,
} from 'node:diagnostics_channel'
import type { IncomingMessage, ServerResponse } from 'node:http'

// @NOTE The diagnostics channels on which the Server reports how it handles
// the requests to its methods and to its catchall, for observability tools to
// subscribe to (e.g. the XrpcServerInstrumentation of
// "@atproto-labs/opentelemetry-node"). Their names and messages are public
// API: tools match them by name, without importing this package.
//
// @see {@link https://nodejs.org/api/diagnostics_channel.html}

/** Whether a method or the catchall handles a request */
export type XrpcRoute = 'method' | 'catchall'

export type XrpcRequestMessage = {
  req: IncomingMessage
  res: ServerResponse
  route: XrpcRoute
  /**
   * The NSID of the method, as registered, or the requested one for the
   * catchall (`undefined` if it is malformed).
   */
  nsid: string | undefined
}

/**
 * Published with an {@link XrpcRequestMessage} when a method or the catchall
 * starts handling a request, before any of its steps.
 */
export const XRPC_REQUEST_CHANNEL = '@atproto/xrpc-server:request'

/**
 * The asynchronous steps of handling a request: authentication (methods
 * only), reading its input (methods only), rate limiting, and running its
 * handler (the `catchall` option, for the catchall). The parameters of a
 * method are verified synchronously, before authentication.
 */
export type XrpcStep = 'auth' | 'input' | 'rate_limit' | 'handler'

/**
 * The context of a step, which its tracing channel publishes: as given, then
 * with the `result` it resolved with (e.g. the input, or the output of a
 * method's handler) or the `error` it failed with.
 */
export type XrpcStepMessage = {
  req: IncomingMessage
  res: ServerResponse
  result?: unknown
  error?: unknown
}

/**
 * The tracing channels of the steps of a request, each traced with
 * `tracePromise()`, so that its events are published in this order: `start`,
 * `end` (once the step returned its promise), then `error` if it failed,
 * `asyncStart` and `asyncEnd` (once it settled). A step that fails ends the
 * request with its error.
 *
 * @see {@link https://nodejs.org/api/diagnostics_channel.html#class-tracingchannel}
 */
export const XRPC_STEP_CHANNELS = {
  auth: '@atproto/xrpc-server:auth',
  input: '@atproto/xrpc-server:input',
  rate_limit: '@atproto/xrpc-server:rate_limit',
  handler: '@atproto/xrpc-server:handler',
} as const satisfies Record<XrpcStep, string>

// @NOTE The channels themselves are internal: only their names are exported
// from the package.

export const requestChannel = channel(XRPC_REQUEST_CHANNEL)

// @NOTE The function a step is traced with must return a native promise: from
// Node.js 26, tracePromise() warns about any other value, even without
// subscribers, and publishes neither `asyncStart` nor `asyncEnd` for it.

export const authChannel: TracingChannel<unknown, XrpcStepMessage> =
  tracingChannel(XRPC_STEP_CHANNELS.auth)
export const inputChannel: TracingChannel<unknown, XrpcStepMessage> =
  tracingChannel(XRPC_STEP_CHANNELS.input)
export const rateLimitChannel: TracingChannel<unknown, XrpcStepMessage> =
  tracingChannel(XRPC_STEP_CHANNELS.rate_limit)
export const handlerChannel: TracingChannel<unknown, XrpcStepMessage> =
  tracingChannel(XRPC_STEP_CHANNELS.handler)
