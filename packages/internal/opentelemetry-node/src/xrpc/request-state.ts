import type { IncomingMessage, ServerResponse } from 'node:http'
import type { RPCMetadata } from '@opentelemetry/core'
import type { XrpcInput, XrpcOutput, XrpcPhase } from '../conventions.js'

// @NOTE Symbol.for() so that the state can be shared by several copies of this
// package.
const kState = Symbol.for('@atproto-labs/opentelemetry-node/xrpc-request')

type StateHolder = { [kState]?: XrpcRequestState }

/** Whether an `@atproto/xrpc-server` method or its catchall handles a request */
export type XrpcRoute = 'method' | 'catchall'

/**
 * What the XrpcServerInstrumentation learns about an incoming XRPC request,
 * until its response closes. Created when the request starts, it attaches
 * itself to the request and response objects (see
 * {@link getXrpcRequestState}).
 */
export class XrpcRequestState {
  readonly startedAt = performance.now()
  headersAt?: number
  /** Set once `@atproto/xrpc-server` handles the request */
  route?: XrpcRoute
  /**
   * The "http.route" of a request routed to a registered method, set on
   * {@link rpcMetadata} when its response closes.
   */
  httpRoute?: string
  /** The RPC metadata of the request, when the HTTP instrumentation saw it */
  rpcMetadata?: RPCMetadata
  input?: XrpcInput
  output?: XrpcOutput
  /** The step that failed, if one did */
  failedStep?: XrpcPhase
  /** Whether the handler ran to completion */
  handled = false

  constructor(readonly res: ServerResponse) {
    ;(res as StateHolder)[kState] = this
    ;(res.req as StateHolder)[kState] = this
  }

  /** The step that failed, for a request that failed */
  get phase(): XrpcPhase {
    if (this.failedStep) return this.failedStep
    if (this.route === 'catchall') {
      // The catchall's handler sends its own response
      return this.handled ? 'handler' : 'routing'
    }
    return this.handled ? 'response' : 'params'
  }
}

/** The state of an XRPC request, from its request or response object. */
export function getXrpcRequestState(
  target: IncomingMessage | ServerResponse | object,
): XrpcRequestState | undefined {
  return (target as StateHolder)[kState]
}
