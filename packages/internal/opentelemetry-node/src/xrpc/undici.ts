import diagnosticsChannel from 'node:diagnostics_channel'
import type { DiagLogger } from '@opentelemetry/api'
import type { UndiciRequestMessage } from './internal-types.js'
import { startXrpcUpstreamCall } from './request-state.js'
import type { UpstreamCallEnd } from './types.js'
import { runSafely } from './utils.js'

// Keyed by undici's request objects
const calls = new WeakMap<object, UpstreamCallEnd>()

/**
 * Tracks the upstream calls made through undici (including `fetch()`) on
 * behalf of an XRPC request, for the XRPC server metrics. Returns the
 * function that stops tracking them.
 *
 * @note undici publishes "undici:request:create" synchronously, in the
 * context of the code making the call. Its other messages are published in
 * whatever context the socket's events run in (e.g. another request's, for a
 * reused connection), so the call is only ever looked up by request object.
 */
export function subscribeUndiciUpstreamCalls(diag: DiagLogger): () => void {
  // @NOTE A subscriber's failure would become an uncaught exception
  const subscribe = (
    name: string,
    onMessage: (message: UndiciRequestMessage) => void,
  ) => subscribeSafely(diag, name, onMessage)

  const unsubscribes = [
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
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe()
  }
}

function subscribeSafely(
  diag: DiagLogger,
  name: string,
  onMessage: (message: UndiciRequestMessage) => void,
): () => void {
  const listener = (message: unknown) => {
    runSafely(diag, () => onMessage(message as UndiciRequestMessage))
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
