import type { IncomingMessage, ServerResponse } from 'node:http'
import type { XrpcInput, XrpcOutput } from '../conventions.js'

// @NOTE Symbol.for() so that the state can be shared by several copies of this
// package.
const kState = Symbol.for('@atproto-labs/opentelemetry-node/xrpc-request')

type StateHolder = { [kState]?: XrpcRequestState }

/**
 * What the XrpcInstrumentation learns about an incoming XRPC request, until
 * its response closes. Created when the request starts, it attaches itself to
 * the request and response objects (see {@link getXrpcRequestState}).
 */
export class XrpcRequestState {
  readonly startedAt = performance.now()
  headersAt?: number
  input?: XrpcInput
  output?: XrpcOutput

  constructor(readonly res: ServerResponse) {
    ;(res as StateHolder)[kState] = this
    ;(res.req as StateHolder)[kState] = this
  }
}

/** The state of an XRPC request, from its request or response object. */
export function getXrpcRequestState(
  target: IncomingMessage | ServerResponse | object,
): XrpcRequestState | undefined {
  return (target as StateHolder)[kState]
}
