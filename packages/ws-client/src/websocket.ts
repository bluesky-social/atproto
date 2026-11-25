import { CloseCode } from './lib/close-codes.js'
import { CloseError } from './lib/errors.js'
import { invokeHook } from './lib/invoke-hook.js'
import { backoffMs, defaultShouldReconnect } from './lib/reconnect-policy.js'
import {
  ABNORMAL_CLOSE_DETAIL,
  type CloseEventDetail,
  type DataMode,
  type MessageOf,
} from './message-channel.js'
import type {
  Sender,
  TransportFactory,
  TransportOptions,
} from './transport/transport.js'

export type Awaitable<T> = T | Promise<T>

/**
 * The receive, liveness, and flow-control options a transport accepts, as a
 * caller supplies them. The per-connection wiring (`url`, `signal`, `onOpen`,
 * `onClose`) is omitted because the reconnect loop supplies it for itself, so a
 * caller can't collide with it.
 *
 * `Partial` because a transport's own contract requires every field — being
 * internal, it is spelled `undefined | T` so a missing one is a type error at the
 * single call site (see {@link TransportOptions}). Out here every field is
 * genuinely optional, and {@link connectionOptions} bridges the two.
 */
type ConnectionOptions<M extends DataMode> = Partial<
  Omit<
    TransportOptions<M>,
    'url' | 'signal' | 'dataMode' | 'onOpen' | 'onClose'
  >
> & { dataMode?: M }

export interface WebSocketOptions<
  M extends DataMode,
> extends ConnectionOptions<M> {
  /**
   * Ceiling of the exponential backoff's base, in seconds. Default 64. Each
   * delay is jittered by ±50% around its base, so a capped one is up to 1.5
   * times this.
   */
  maxReconnectSeconds?: number
  /**
   * How long a connection must stay up for the backoff to start over, in
   * milliseconds. Default 5000. A connection that opens and then fails sooner
   * (an error frame or a close right after the upgrade, a message the consumer
   * rejects) counts as one more failure, so an endpoint that accepts and then
   * drops every connection is retried ever more slowly rather than every ~1s.
   * A normal close (1000) from the server is not a failure, and starts the
   * backoff over however soon it comes. `0` restarts the backoff after any
   * connection that opens.
   */
  stableAfterMs?: number
  /** Abort to end the stream permanently; the iterator rejects with the reason. */
  signal?: AbortSignal
  /**
   * Controls reconnection. `true` (the default) uses the built-in policy
   * ({@link defaultShouldReconnect}: typed errors self-classify, close codes
   * by RFC 6455). `false` never reconnects — the first end is terminal. A
   * function fully replaces the default classification.
   */
  shouldReconnect?: boolean | ((error: unknown, attempt: number) => boolean)
  /**
   * The stream is live for the first time. Fires once, just before the first
   * `onConnect`, and pairs with `onClose` to bookend the stream.
   *
   * Takes no sender: per-connection concerns belong to `onConnect`, which fires
   * for the first connection too.
   *
   * Hooks are called with `this` pinned to `null` and must not throw — a thrown
   * error is re-thrown as an uncaught exception on a microtask.
   */
  onOpen?: () => void
  /**
   * A connection is up, including the first. `sender` is valid until that
   * connection ends, after which its `send()` rejects — so use the one handed
   * to the most recent `onConnect`, never a retained older one.
   */
  onConnect?: (sender: Sender<M>) => void
  /**
   * The current connection ended, so the sender last handed out is now dead.
   *
   * Pairs with `onConnect` exactly, and a dial that never connected produces
   * neither. So a stream stuck retrying reports one `onDisconnect` for the
   * connection it lost, then an `onReconnect` per failed dial.
   *
   * This, not `onReconnect`, is where to stop using a sender: the loop only
   * advances when the consumer pulls, so `onReconnect` can arrive long after the
   * socket died.
   */
  onDisconnect?: () => void
  /**
   * A connection ended with an error the stream will not retry, so this is the
   * end of the stream. The same error is what the iterator rejects with, so a
   * caller can handle it here, in a `catch` around the loop, or both.
   */
  onError?: (error: unknown) => void
  /**
   * A connection ended with an error and a retry is coming, `attempt` counting
   * consecutive failures since the last stable connection (see
   * {@link WebSocketOptions.stableAfterMs}), so `0` is the first retry of a
   * cycle.
   *
   * Unlike `onError` this is the *only* place such a failure surfaces: the stream
   * swallows it and keeps going, so a caller that wants to see transient trouble
   * has to observe it here.
   */
  onReconnect?: (error: unknown, reconnect: { attempt: number }) => void
  /**
   * Awaited before each redial, alongside the backoff, so that a new connection
   * waits for whatever the previous one left running (e.g. handlers it
   * cancelled). Called right after `onReconnect`, with the same `attempt`.
   *
   * `signal` aborts when the stream does (it may already be aborted), and the
   * redial waits for the returned promise regardless: settle it promptly then.
   * A rejection ends the stream with that error, or with the abort reason once
   * aborted.
   */
  beforeReconnect?: (reconnect: {
    attempt: number
    signal: AbortSignal
  }) => Awaitable<void>
  /**
   * The stream ended. Fires exactly once per started stream, however it ended,
   * and only once the local socket is closed — so a caller can treat it as
   * "teardown is done". The end of a `for await` over the stream carries the same
   * guarantee, since a transport settles its iteration only after its socket has
   * closed.
   *
   * `detail` is whatever the transport observed, or a 1006 abnormal close if the
   * stream ended without any connection having closed — a stop while parked in
   * backoff between attempts, say. `wasClean: true` means the close was orderly
   * on our end, not that the peer acknowledged it.
   */
  onClose?: (detail: CloseEventDetail) => void
}

/**
 * A reconnecting stream of WebSocket messages: `for await` over it and the
 * stream spans reconnects, so a consumer never has to notice that the
 * underlying connection was torn down and replaced. Ends on `break` (or a
 * throw) out of the loop, or an aborted `signal` (see
 * {@link WebSocketOptions.signal}). When aborting, use a {@link CloseError} to
 * control the close code and message sent to the server; any other reason
 * results in a normal close with code 1000 and no message.
 *
 * Calling `throw(error)` on the generator ends the current connection with a
 * normal close, discarding what it had buffered, and handles `error` exactly
 * like a connection failure: when {@link WebSocketOptions.shouldReconnect}
 * retries it, it is reported to `onReconnect` and `throw()` resolves with the
 * first message of the next connection; otherwise it is reported to `onError`
 * and `throw()` rejects with it. This
 * is how a caller rejects a connection over a message it received (a malformed
 * frame, a protocol-level error message).
 */
export type WebSocketIterable<M extends DataMode = 'auto'> = AsyncGenerator<
  MessageOf<M>,
  void,
  unknown
>

/**
 * Binds a platform transport factory into the public `websocket()` generator.
 * Called once per entrypoint; the `#transport` imports condition selects the
 * platform.
 */

export async function* websocketFactory<M extends DataMode = 'auto'>(
  url: string | URL | (() => Awaitable<string | URL>),
  createTransport: TransportFactory,
  options: WebSocketOptions<M> = {},
): WebSocketIterable<M> {
  const { signal } = options
  const maxMs = 1000 * (options.maxReconnectSeconds ?? 64)
  const stableAfterMs = options.stableAfterMs ?? 5000
  const shouldReconnect = normalizeShouldReconnect(options.shouldReconnect)

  // Consecutive failed connections since the last one that worked: one that
  // stayed up for `stableAfterMs`, or that the peer ended with a normal close.
  // So the backoff restarts from 1s after either, and only escalates across
  // repeated failures with nothing working in between.
  let retries = 0
  let firstOpen = true
  // How the last connection ended, recorded by the transport's `onClose` below.
  // A transport settles its iteration only after its socket has closed, so this
  // is always already set when a `yield*` resumes or rejects — which is what
  // lets both the thrown CloseError and the terminal hook read it directly,
  // with no synchronization of their own.
  let closeDetail: CloseEventDetail | undefined

  try {
    for (;;) {
      // One abort check for every way this loop is entered: the first pull (the
      // generator body doesn't run until then, so an already-aborted signal
      // rejects that `next()` rather than the call that created the generator),
      // and each re-entry after a backoff.
      signal?.throwIfAborted()

      // A transport is created already connecting and has no close method —
      // aborting is the only way to end it. Forwarding the caller's signal in
      // means an outer abort reaches the socket; aborting in the `finally`
      // means every exit path tears the connection down exactly once.
      const teardown = new AbortController()
      forwardAbort(signal, teardown)
      let opened = false
      let openedAt = 0
      // Per-attempt, and cleared here rather than only written on success: a
      // detail left over from an earlier connection would otherwise be reported
      // as this stream's ending.
      closeDetail = undefined
      try {
        // Resolved within the attempt, so that a failure (a transient one, while
        // looking up where to connect) is classified like a failed dial rather
        // than ending the stream behind the policy's and the hooks' back.
        const resolved = typeof url === 'function' ? await url() : url
        // Resolving the url is an async gap of its own: an abort that lands
        // while it's in flight must not fall through to a connection nothing
        // tears down.
        signal?.throwIfAborted()

        const transport = createTransport<M>({
          // The transport-facing subset of the caller's options
          dataMode: options.dataMode ?? ('auto' as M),
          protocols: options.protocols,
          headers: options.headers,
          heartbeat: options.heartbeat,
          idleTimeoutMs: options.idleTimeoutMs,
          handshakeTimeoutMs: options.handshakeTimeoutMs,
          highWaterMark: options.highWaterMark,
          maxBufferedBytes: options.maxBufferedBytes,
          maxPayload: options.maxPayload,
          lookup: options.lookup,
          // Transport options wired by this websocket implementation and not directly by the caller
          url: resolved,
          signal: teardown.signal,
          // The sender handed out is the transport's own: its send() already
          // rejects once this connection is no longer open, which the
          // transport knows the moment its socket closes, errors, or aborts.
          onOpen: (sender) => {
            opened = true
            openedAt = performance.now()
            // onOpen bookends the stream and fires once, before the first
            // onConnect; onConnect fires for every connection including this
            // one.
            if (firstOpen) {
              firstOpen = false
              invokeHook(options.onOpen)
            }
            invokeHook(options.onConnect, sender)
          },
          onClose: (detail) => {
            closeDetail = detail
            // Only for a connection that actually connected, and only once:
            // this is what makes onConnect/onDisconnect pair exactly.
            if (opened) {
              opened = false
              // A stable connection: the backoff starts over. Timed here rather
              // than in the `catch` below, which only runs once the consumer
              // pulls again, possibly long after the socket closed.
              if (performance.now() - openedAt >= stableAfterMs) retries = 0
              invokeHook(options.onDisconnect)
            }
          },
        })

        // Per the ordinary iterator contract, a transport reports a failure by
        // rejecting and an orderly close by completing. So a close arrives
        // here as a normal completion, and this layer turns its detail into
        // the error the policy below classifies — which saves transports from
        // inventing an error for something that isn't one. `closeDetail` is
        // always already recorded here, since a transport settles its iteration
        // only after its socket has closed.
        //
        // A consumer `break` also lands here, resuming with a return
        // completion: it runs the `finally` and leaves the loop without
        // reaching the throw.
        //
        // A consumer `throw()` is forwarded to the transport, which closes the
        // connection and rejects with the thrown error once the socket is down.
        // That lands in the `catch` below like any connection failure, which is
        // how a caller rejects a connection over a message it received.
        yield* transport
        throw closeError(closeDetail)
      } catch (error) {
        // An abort is the caller's decision, not a connection failure:
        // surface the reason rather than classifying it as retryable.
        signal?.throwIfAborted()

        // Keyed on the code rather than on `wasClean`, which asks a different
        // question: whether the closing handshake completed. A fatal 1002
        // protocol close completes its handshake too, and must still reject.
        const endedNormally =
          error instanceof CloseError && error.code === CloseCode.Normal

        // A peer's 1000 means the connection did its job (RFC 6455 §7.4.1),
        // however briefly it was up: the backoff starts over, as after a stable
        // connection. Decided here on the error rather than in `onClose` on the
        // code, which can read 1000 for a close this side initiated too — a
        // consumer's `throw()` closes with 1000. That rejection lands here as
        // its own error, and must still count as a failure.
        if (endedNormally) retries = 0

        const willReconnect = shouldReconnect(error, retries)
        // A 1000 close goes to the policy like anything else, so an override can
        // re-dial a server that closes after each batch. But when the policy
        // declines, a peer that ended the session normally is a *completed*
        // stream, not a failure the consumer has to catch.
        if (!willReconnect && endedNormally) return

        // Two hooks rather than one with an optional argument, because they
        // report different things: `onReconnect` is the only place a swallowed
        // failure surfaces, while an `onError` error is also what the iterator
        // rejects with — so a caller can handle it there or in a `catch`.
        if (!willReconnect) {
          invokeHook(options.onError, error)
          throw error
        }
        invokeHook(options.onReconnect, error, { attempt: retries })

        // Backoff lives in the one branch that actually retries rather than at
        // the top of the loop, because the other three exits (a fatal error
        // rethrowing, a non-reconnectable clean close returning, a consumer
        // `break` resuming at the `yield*`) must not be delayed by it.
        // Post-increment so the first reconnect waits ~1s (2^0) and each
        // consecutive failure escalates; a stable connection or a normal close
        // resets to 0.
        //
        // The redial waits for both the backoff and `beforeReconnect`. Its own
        // controller cuts the backoff short if `beforeReconnect` rejects.
        const backoff = new AbortController()
        forwardAbort(signal, backoff)
        try {
          await Promise.all([
            options.beforeReconnect?.call(null, {
              attempt: retries,
              signal: backoff.signal,
            }),
            sleep(backoffMs(retries++, maxMs), backoff.signal),
          ])
        } catch (error) {
          // An abort is the caller's decision: surface its reason rather than
          // however `beforeReconnect` reacted to it.
          signal?.throwIfAborted()
          throw error
        } finally {
          backoff.abort()
        }
        // Loop: the check at the top catches an abort that landed during the
        // backoff, then the url is re-resolved and redialed.
      } finally {
        // Also detaches the forwarding listener, which is bound to this
        // controller's own signal.
        teardown.abort()
      }
    }
  } finally {
    // The single terminal transition: runs however the stream ends, exactly
    // once. A generator that was never pulled never gets here.
    //
    // No waiting for the close: a transport settles its iteration only after
    // its socket has closed and its detail was reported, so by the time this
    // runs there is nothing left to synchronize with. `closeDetail` is unset
    // only when no connection ever closed — a stop while parked in backoff, or
    // a transport that threw at construction — where an abnormal close is the
    // honest answer.
    invokeHook(options.onClose, closeDetail ?? ABNORMAL_CLOSE_DETAIL)
  }
}

// The error a completed transport iteration is classified as. A transport only
// completes when the connection closed in an orderly way, so there is always a
// recorded detail — but synthesize an abnormal close if one ever completes
// without reporting one, rather than classifying `undefined`.
function closeError(detail: CloseEventDetail | undefined): CloseError {
  const { code, reason, wasClean } = detail ?? ABNORMAL_CLOSE_DETAIL
  return new CloseError(code, reason, wasClean)
}

function normalizeShouldReconnect(
  option: boolean | ((error: unknown, attempt: number) => boolean) | undefined,
): (error: unknown, attempt: number) => boolean {
  if (typeof option === 'function') return option
  if (option === false) return () => false
  return defaultShouldReconnect
}

// Forwards an abort from `source` (the caller's signal, if any) into `target`,
// preserving the reason — which is what decides how the socket ends.
//
// Bound with `{ signal: target.signal }`, so aborting the target detaches the
// listener. There's no separate cleanup to remember, and a per-attempt
// controller that's always aborted in a `finally` can never leak one.
//
// An abort that already happened is forwarded at once, since the event won't
// fire again: user code (`shouldReconnect`, the hooks) runs between the loop's
// abort checks and some of these calls.
function forwardAbort(
  source: AbortSignal | undefined,
  target: AbortController,
): void {
  if (!source) return
  if (source.aborted) {
    target.abort(source.reason)
    return
  }
  source.addEventListener('abort', () => target.abort(source.reason), {
    once: true,
    signal: target.signal,
  })
}

// Resolves after `ms`, or promptly when `signal` aborts. Never rejects — the
// caller classifies the stop itself.
//
// The timer stays ref'd on purpose: a process whose only pending work is this
// backoff should stay alive to reconnect rather than exiting mid-wait.
function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (signal?.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const onStop = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onStop)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onStop, { once: true })
  })
}
