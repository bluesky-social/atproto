import { type EventEmitter, errorMonitor } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { type Context, context, createContextKey } from '@opentelemetry/api'
import { RPCType, getRPCMetadata } from '@opentelemetry/core'
import type { XrpcInput, XrpcOutput } from './conventions.js'

// @NOTE Symbol.for() and createContextKey() (which also uses Symbol.for()) so
// that the state can be shared by several copies of this package.
const kState = Symbol.for('@atproto-labs/opentelemetry-node/xrpc-request')
const UNTRACKED_UPSTREAM_KEY = createContextKey(
  '@atproto-labs/opentelemetry-node/xrpc-upstream-untracked',
)

type StateHolder = { [kState]?: XrpcRequestState }

/**
 * What the XRPC instrumentations learn about an incoming XRPC request, until
 * its response closes. Created by the http instrumentation when the request
 * starts (only when XRPC metrics are enabled), and attached to the request,
 * the response and the request's RPC metadata (so that it can be found from
 * the active context).
 */
export class XrpcRequestState {
  readonly startedAt = performance.now()
  headersAt?: number
  /** Time spent waiting for upstream calls until {@link headersAt}. */
  upstreamTimeAtHeaders = 0
  forwarded = false
  calledUpstream = false
  /** A server-side failure (rather than the client) cut the response short. */
  failedAfterHeaders = false
  input?: XrpcInput
  output?: XrpcOutput

  private activeCalls = 0
  private activeSince = 0
  private upstreamTime = 0

  constructor(
    readonly res: ServerResponse,
    /** The `xrpc.service` of the request, if it is proxied or forwarded. */
    readonly service: string,
  ) {}

  onHeaders(now: number) {
    this.headersAt = now
    this.upstreamTimeAtHeaders = this.upstreamTimeAt(now)
  }

  /**
   * Time during which at least one upstream call was in flight, until `now`.
   *
   * @note A union rather than a sum: concurrent calls only count once.
   */
  upstreamTimeAt(now: number): number {
    return (
      this.upstreamTime + (this.activeCalls > 0 ? now - this.activeSince : 0)
    )
  }

  startUpstreamCall(): UpstreamCallEnd {
    this.calledUpstream = true
    if (this.activeCalls++ === 0) this.activeSince = performance.now()

    let ended = false
    return (failed = false) => {
      if (ended) return
      ended = true
      if (--this.activeCalls === 0) {
        this.upstreamTime += performance.now() - this.activeSince
      }
      // @NOTE Before the headers, a failed call gets the handler to respond
      // with an error, not to cut the response short. A failure caused by the
      // client going away (destroying the response) is the client's.
      if (failed && this.headersAt !== undefined && !this.res.destroyed) {
        this.failedAfterHeaders = true
      }
    }
  }

  /**
   * Watches a stream the response body is piped from: if it fails while the
   * response is still open, the failure is the server's (CC1).
   */
  monitorOutputStream(stream: EventEmitter) {
    // @NOTE errorMonitor does not count as handling "error" events, so this
    // doesn't change how the stream's failures are handled. When the client
    // goes away first, the response is destroyed before the stream is.
    stream.on(errorMonitor, () => {
      if (!this.res.destroyed) this.failedAfterHeaders = true
    })
  }
}

/** Ends an upstream call, telling whether it failed. Idempotent. */
export type UpstreamCallEnd = (failed?: boolean) => void

export function attachXrpcRequestState(
  state: XrpcRequestState,
  ...holders: object[]
) {
  for (const holder of holders) (holder as StateHolder)[kState] = state
}

/**
 * The state of an XRPC request, from its request or response object. Only
 * available when XRPC metrics are enabled.
 */
export function getXrpcRequestState(
  target: IncomingMessage | ServerResponse | object,
): XrpcRequestState | undefined {
  return (target as StateHolder)[kState]
}

/** The state of the XRPC request a context belongs to. */
export function getContextXrpcRequestState(
  ctx: Context = context.active(),
): XrpcRequestState | undefined {
  const rpcMetadata = getRPCMetadata(ctx)
  return rpcMetadata?.type === RPCType.HTTP
    ? getXrpcRequestState(rpcMetadata)
    : undefined
}

/**
 * Tells the XRPC metrics that the request was forwarded to another service
 * (`xrpc.mode="forward"`), e.g. from an instrumentation of the function that
 * forwards requests. The service is taken from its `atproto-proxy` header.
 * Does nothing when XRPC metrics are disabled.
 */
export function markXrpcForwarded(req: IncomingMessage): void {
  const state = getXrpcRequestState(req)
  if (state) state.forwarded = true
}

/**
 * Returns a context in which upstream calls are not attributed to the XRPC
 * request `ctx` belongs to. Use it for work that request only schedules (e.g.
 * background tasks), which it does not wait for before responding.
 */
export function suppressXrpcUpstreamTracking(ctx: Context): Context {
  return ctx.setValue(UNTRACKED_UPSTREAM_KEY, true)
}

/**
 * Starts tracking an upstream call (or any wait for another service) made on
 * behalf of the XRPC request `ctx` belongs to. Only calls that start before
 * the response headers count: their time is subtracted from the request's
 * `xrpc.server.self_time`, and they make it `local_upstream`.
 *
 * @returns A function that ends the call, or `undefined` when it isn't
 * tracked.
 */
export function startXrpcUpstreamCall(
  ctx: Context = context.active(),
): UpstreamCallEnd | undefined {
  if (ctx.getValue(UNTRACKED_UPSTREAM_KEY)) return undefined
  const state = getContextXrpcRequestState(ctx)
  if (!state || state.headersAt !== undefined) return undefined
  return state.startUpstreamCall()
}
