import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  type Attributes,
  type Histogram,
  type Span,
  ValueType,
  trace,
} from '@opentelemetry/api'
import {
  InstrumentationBase,
  type InstrumentationConfig,
} from '@opentelemetry/instrumentation'
import pkg from '@atproto/pds/package.json' with { type: 'json' }
import {
  ATTR_XRPC_METHOD,
  ATTR_XRPC_PROXY,
} from '@atproto-labs/opentelemetry-node/conventions'
import {
  PROXY_DISPATCH_CHANNEL,
  PROXY_ERROR_CHANNEL,
  PROXY_RESPONSE_CHANNEL,
  type ProxyMessage,
} from './pipethrough-diagnostics.js'

/** How forwarding a request went (see {@link ProxyResult}) */
export const ATTR_XRPC_PROXY_RESULT = 'xrpc.proxy.result'

/**
 * The `xrpc.method` and `xrpc.proxy` on metrics, of any other value: spans have
 * the upstream service a request was forwarded to whatever it is, metrics only
 * the known ones, as clients choose it.
 */
export const XRPC_PROXY_UNKNOWN = 'unknown'

/**
 * Time from sending a request to an upstream service to its response headers,
 * or to its failure (s).
 */
export const METRIC_XRPC_PROXY_TIME_TO_HEADERS = 'xrpc.proxy.time_to_headers'

export const PROXY_RESULT_VALUES = [
  /** The upstream response was forwarded in full */
  'ok',
  /** The upstream service answered with a client error (4xx) */
  'rejected',
  /** The upstream service answered with a server error (5xx) */
  'error',
  /** The PDS's own limit on requests to the upstream service turned it away */
  'limited',
  /** The upstream service could not be reached, or did not answer */
  'unreachable',
  /** The upstream response failed after its headers */
  'upstream_aborted',
  /** The client disconnected before the response was sent in full */
  'client_aborted',
] as const
export type ProxyResult = (typeof PROXY_RESULT_VALUES)[number]

const TIME_TO_HEADERS_BUCKETS = [
  0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30,
]

export type ProxyInstrumentationConfig = InstrumentationConfig & {
  /**
   * The upstream services (`did:...#<id>`, e.g.
   * `did:web:api.bsky.app#bsky_appview`) whose `xrpc.proxy` is reported as is
   * on metrics. Any other is reported as {@link XRPC_PROXY_UNKNOWN}.
   */
  knownProxies?: Iterable<string>
}

type ProxyState = {
  dispatchedAt: number
  /** When the upstream response headers arrived, or the request failed */
  settledAt?: number
  /** The span that was active when the request was sent */
  span?: Span
  recorded?: boolean
}

/**
 * Instruments the requests the PDS proxies to upstream services, from the
 * diagnostics channels pipethrough.ts publishes on (see
 * ./pipethrough-diagnostics.ts):
 * - it records {@link METRIC_XRPC_PROXY_TIME_TO_HEADERS}, by method
 *   (`xrpc.method`, `unknown` from the catchall), upstream service
 *   (`xrpc.proxy`) and result (`xrpc.proxy.result`);
 * - it sets `xrpc.proxy` and `xrpc.proxy.result` on the span
 *   that is active when the request is sent (the span of the xrpc-server
 *   handler), while it lasts.
 *
 * @note No module is patched: it only needs to be registered.
 */
export class ProxyInstrumentation extends InstrumentationBase<ProxyInstrumentationConfig> {
  // @NOTE "declare": set from the base class constructor (see setConfig(),
  // _updateMetricInstruments() and enable()), so must not be reset once it
  // returns.
  declare private knownProxies: ReadonlySet<string>
  declare private timeToHeaders?: Histogram
  declare private unsubscribers?: Array<() => void>
  private readonly states = new WeakMap<ProxyMessage, ProxyState>()

  constructor(config: ProxyInstrumentationConfig = {}) {
    super('@atproto/pds/proxy', pkg.version, config)
  }

  /** @note Also called by the base class constructor. */
  override setConfig(config: ProxyInstrumentationConfig = {}) {
    super.setConfig(config)
    this.knownProxies = new Set(config.knownProxies)
  }

  /** @note Also called by the base class constructor. */
  protected override _updateMetricInstruments() {
    this.timeToHeaders = this.meter.createHistogram(
      METRIC_XRPC_PROXY_TIME_TO_HEADERS,
      {
        description:
          'Time from sending requests to upstream services to their response headers (or to their failure).',
        unit: 's',
        valueType: ValueType.DOUBLE,
        advice: { explicitBucketBoundaries: TIME_TO_HEADERS_BUCKETS },
      },
    )
  }

  protected override init() {
    return []
  }

  /** @note Also called by the base class constructor. */
  override enable() {
    super.enable()
    this.unsubscribers ??= [
      subscribeChannel(PROXY_DISPATCH_CHANNEL, (message) => {
        this.onDispatch(message as ProxyMessage)
      }),
      subscribeChannel(PROXY_RESPONSE_CHANNEL, (message) => {
        this.onResponse(message as ProxyMessage)
      }),
      subscribeChannel(PROXY_ERROR_CHANNEL, (message) => {
        this.onError(message as ProxyMessage)
      }),
    ]
  }

  override disable() {
    super.disable()
    if (this.unsubscribers) {
      for (const unsubscribe of this.unsubscribers) unsubscribe()
      this.unsubscribers = undefined
    }
  }

  private onDispatch(message: ProxyMessage) {
    this.runSafely(() => {
      const span = trace.getActiveSpan()
      this.states.set(message, { dispatchedAt: performance.now(), span })

      span?.setAttribute(ATTR_XRPC_PROXY, `${message.did}#${message.serviceId}`)
    })
  }

  private onResponse(message: ProxyMessage) {
    this.runSafely(() => {
      const state = this.states.get(message)
      if (!state) return
      state.settledAt = performance.now()

      const status = message.statusCode ?? 0
      if (status >= 500) return this.record(message, state, 'error')
      if (status >= 400) return this.record(message, state, 'rejected')

      const { res } = message
      if (isClientGone(res))
        return this.record(message, state, 'client_aborted')
      res.once('close', () => {
        this.runSafely(() => {
          this.record(message, state, getForwardingResult(message))
        })
      })
    })
  }

  private onError(message: ProxyMessage) {
    this.runSafely(() => {
      const state = this.states.get(message)
      // @NOTE The catchall's failures to write the upstream response are
      // reported too: its closing tells how it went.
      if (!state || state.settledAt !== undefined) return
      state.settledAt = performance.now()

      this.record(
        message,
        state,
        isClientGone(message.res)
          ? 'client_aborted'
          : message.limited
            ? 'limited'
            : 'unreachable',
      )
    })
  }

  private record(
    message: ProxyMessage,
    state: ProxyState,
    result: ProxyResult,
  ) {
    if (state.recorded) return
    state.recorded = true

    const proxy = `${message.did}#${message.serviceId}`
    const attributes: Attributes = {
      [ATTR_XRPC_METHOD]:
        message.route === 'handler'
          ? getMethodRoute(message.req)
          : XRPC_PROXY_UNKNOWN,
      [ATTR_XRPC_PROXY]: this.knownProxies.has(proxy)
        ? proxy
        : XRPC_PROXY_UNKNOWN,
      [ATTR_XRPC_PROXY_RESULT]: result,
    }
    const end = state.settledAt ?? performance.now()
    this.timeToHeaders?.record((end - state.dispatchedAt) / 1e3, attributes)

    if (state.span?.isRecording()) {
      state.span.setAttribute(ATTR_XRPC_PROXY_RESULT, result)
    }
  }

  /**
   * Runs instrumentation code from a channel subscriber or an event listener,
   * where Node.js would rethrow a failure as an uncaught exception.
   */
  private runSafely(fn: () => void) {
    try {
      fn()
    } catch (err) {
      this._diag.error('Proxy instrumentation failure', err)
    }
  }
}

function subscribeChannel(
  name: string,
  listener: (message: unknown) => void,
): () => void {
  subscribe(name, listener)
  return () => unsubscribe(name, listener)
}

/**
 * Whether the client disconnected before its response was sent in full.
 *
 * @note A response destroyed with an error was cut short by the server (e.g.
 * the upstream response it was writing failed). One the client closed first
 * has none: later failures can't destroy it again.
 */
function isClientGone(res: ServerResponse): boolean {
  return res.destroyed && !res.writableFinished && !res.errored
}

/** How forwarding a response went, once it closed. */
function getForwardingResult({ res, body }: ProxyMessage): ProxyResult {
  if (isClientGone(res)) return 'client_aborted'
  // @NOTE The handler of a method reads the upstream body, which fails when
  // the upstream response does, even if the handler then answers the request.
  if (res.errored || body?.errored) return 'upstream_aborted'
  return 'ok'
}

/**
 * The method of the handler that proxies a request, from the route express
 * matched (`/xrpc/<nsid>`, which xrpc-server registers for each method), so
 * that its cardinality is bounded by the methods the PDS registers.
 */
function getMethodRoute(req: IncomingMessage): string {
  const { route } = req as { route?: { path?: unknown } }
  const path = route?.path
  return typeof path === 'string' &&
    path.startsWith('/xrpc/') &&
    !path.includes(':')
    ? path.slice('/xrpc/'.length)
    : XRPC_PROXY_UNKNOWN
}
