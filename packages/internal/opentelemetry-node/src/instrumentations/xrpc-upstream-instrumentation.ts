import diagnosticsChannel from 'node:diagnostics_channel'
import {
  InstrumentationBase,
  type InstrumentationConfig,
} from '@opentelemetry/instrumentation'
import { type UpstreamCallEnd, startXrpcUpstreamCall } from '../xrpc-request.js'

type UndiciRequestMessage = { request: object }

// @NOTE Module scoped: enable() runs from the base class constructor, before
// instance fields are initialized. Keyed by undici's request objects.
const calls = new WeakMap<object, UpstreamCallEnd>()

/**
 * Tracks the upstream calls made through undici (including `fetch()`) on
 * behalf of an XRPC request, for the XRPC server metrics (see
 * XrpcMetricsOptions). Calls made through node:http are tracked by the
 * XrpcHttpInstrumentation.
 *
 * @note undici publishes "undici:request:create" synchronously, in the
 * context of the code making the call. Its other messages are published in
 * whatever context the socket's events run in (e.g. another request's, for a
 * reused connection), so the call is only ever looked up by request object.
 */
export class XrpcUpstreamInstrumentation extends InstrumentationBase {
  private subscriptions?: Array<() => void>

  constructor(config: InstrumentationConfig = {}) {
    super('@atproto-labs/opentelemetry-node/xrpc-upstream', '1.0.0', config)
  }

  protected init() {
    return []
  }

  override enable() {
    super.enable()
    if (this.subscriptions) return
    this.subscriptions = [
      subscribe('undici:request:create', ({ request }) => {
        const end = startXrpcUpstreamCall()
        if (end) calls.set(request, end)
      }),
      subscribe('undici:request:trailers', ({ request }) => {
        endCall(request, false)
      }),
      subscribe('undici:request:error', ({ request }) => {
        endCall(request, true)
      }),
    ]
  }

  override disable() {
    super.disable()
    this.subscriptions?.forEach((unsubscribe) => unsubscribe())
    this.subscriptions = undefined
  }
}

function subscribe(
  name: string,
  onMessage: (message: UndiciRequestMessage) => void,
): () => void {
  const listener = (message: unknown) => {
    onMessage(message as UndiciRequestMessage)
  }
  diagnosticsChannel.subscribe(name, listener)
  return () => diagnosticsChannel.unsubscribe(name, listener)
}

function endCall(request: object, failed: boolean) {
  const end = calls.get(request)
  if (end) {
    calls.delete(request)
    end(failed)
  }
}
