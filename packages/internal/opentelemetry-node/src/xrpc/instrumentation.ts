import type { ClientRequest, IncomingMessage, ServerResponse } from 'node:http'
import { type Span, context } from '@opentelemetry/api'
import { RPCType, getRPCMetadata } from '@opentelemetry/core'
import type { InstrumentationNodeModuleDefinition } from '@opentelemetry/instrumentation'
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http'
import {
  ATTR_HTTP_ROUTE,
  ATTR_XRPC_METHOD,
  ATTR_XRPC_PROXIED,
  ATTR_XRPC_PROXY,
} from '../conventions.js'
import type { ModuleShim } from './internal-types.js'
import { XrpcMetricsRecorder } from './metrics.js'
import { startXrpcUpstreamCall } from './request-state.js'
import { getXrpcRoute } from './routes.js'
import type { XrpcInstrumentationConfig } from './types.js'
import { subscribeUndiciUpstreamCalls } from './undici.js'
import { extractUrlXrpcMethodName } from './url.js'
import { runSafely } from './utils.js'
import { createXrpcServerModuleDefinition } from './xrpc-server.js'

const XRPC_HTTP_METHODS = new Set(['GET', 'POST', 'OPTIONS', 'HEAD'])

/** Where a hook composed by the instrumentation keeps the configured one */
const kConfiguredHook = Symbol('configuredHook')

type Hook<A extends unknown[]> = ((...args: A) => void) & {
  [kConfiguredHook]?: (...args: A) => void
}

/**
 * The HTTP instrumentation of services that serve XRPC (see
 * `@atproto/xrpc-server`). Extends the HTTP instrumentation with:
 * - spans of XRPC requests named after the requested method;
 * - the "http.route" of the HTTP server metrics of XRPC requests set to the
 *   method they were routed to (see {@link getXrpcRoute});
 * - the XRPC server metrics (`xrpc.server.*`), for which it also patches
 *   `@atproto/xrpc-server` (inputs and outputs of its methods) and tracks
 *   upstream calls (made through undici and node:http).
 */
export class XrpcInstrumentation extends HttpInstrumentation {
  // @NOTE "declare": set from the base class constructor (see setConfig() and
  // enable()), so must not be reset once it returns.
  declare private recorder: XrpcMetricsRecorder
  declare private unsubscribeUpstream?: () => void

  constructor(config: XrpcInstrumentationConfig = {}) {
    super(config)
  }

  /**
   * Sets the configuration, with the instrumentation's own hooks composed with
   * the configured ones.
   *
   * @note Also called by the base class constructor.
   */
  override setConfig(config: XrpcInstrumentationConfig = {}) {
    const recorder = new XrpcMetricsRecorder(config.xrpcMetrics)
    // @NOTE There is no meter yet when called from the base class constructor:
    // _updateMetricInstruments() then creates the instruments.
    if (this.meter) recorder.updateInstruments(this.meter)
    this.recorder = recorder

    const applyCustomAttributesOnSpan = configuredHook(
      config.applyCustomAttributesOnSpan,
    )
    const requestHook = configuredHook(config.requestHook)
    const responseHook = configuredHook(config.responseHook)

    super.setConfig({
      ...config,
      // Names the span after the requested XRPC method, for both incoming and
      // outgoing requests.
      //
      // @NOTE Must be applyCustomAttributesOnSpan (fires on response finish),
      // not requestHook (fires on request start): on finish, the http
      // instrumentation renames the span after the route, clobbering anything
      // a requestHook set. This hook runs after that, so it wins.
      applyCustomAttributesOnSpan: this.composeHook(
        applyCustomAttributesOnSpan,
        nameXrpcSpan,
      ),
      // Tracks the upstream calls (made through node:http) of the XRPC
      // request they are made for.
      requestHook: this.composeHook(requestHook, (span, request) => {
        if (isClientRequest(request)) this.trackUpstreamCall(request)
      }),
      // Sets the XRPC route recorded on the HTTP server metrics, and records
      // the XRPC server metrics.
      responseHook: this.composeHook(responseHook, (span, response) => {
        if (isServerResponse(response)) this.onServerResponse(response)
      }),
    })
  }

  override init() {
    const definitions = super.init()
    const newDefinitions = [
      ...definitions,
      createXrpcServerModuleDefinition(this.getModuleShim()),
    ]

    // @NOTE HttpInstrumentation types its init() as returning its two module
    // definitions (http and https)
    return newDefinitions as [
      InstrumentationNodeModuleDefinition,
      InstrumentationNodeModuleDefinition,
    ]
  }

  override enable() {
    super.enable()
    this.unsubscribeUpstream ??= subscribeUndiciUpstreamCalls(this._diag)
  }

  override disable() {
    super.disable()
    this.unsubscribeUpstream?.()
    this.unsubscribeUpstream = undefined
  }

  protected override _updateMetricInstruments() {
    super._updateMetricInstruments()
    this.recorder.updateInstruments(this.meter)
  }

  private onServerResponse(response: ServerResponse) {
    const rpcMetadata = getRPCMetadata(context.active())
    if (rpcMetadata?.type !== RPCType.HTTP) return

    const { method, url } = response.req
    if (!method || !XRPC_HTTP_METHODS.has(method)) return
    if (!extractUrlXrpcMethodName(url)) return

    // @NOTE Preflights are answered by the CORS middleware, not by XRPC
    const { recorder } = this
    const state =
      method !== 'OPTIONS'
        ? recorder.startRequest(response, rpcMetadata)
        : undefined

    // @NOTE The only "close" listener we add to the response. The http
    // instrumentation adds its own right after calling the response hook, and
    // records the HTTP server metrics from it, with the route set here. The
    // route must be set on close: the express instrumentation overwrites it
    // on every layer it enters.
    response.once('close', () => {
      runSafely(this._diag, () => {
        rpcMetadata.route = getXrpcRoute(response.req)
        if (state) recorder.endRequest(state)
      })
    })
  }

  /**
   * @note Only a "close" listener: "response" or "data" listeners would change
   * how the response is consumed.
   */
  private trackUpstreamCall(request: ClientRequest) {
    const end = startXrpcUpstreamCall()
    if (!end) return
    request.once('close', () => {
      runSafely(this._diag, () => {
        // @NOTE Node.js sets "res" (undocumented) on the request when the
        // response starts
        const { res } = request as { res?: IncomingMessage | null }
        end(!res?.complete)
      })
    })
  }

  /**
   * Runs the instrumentation's own hook, then the configured one. A failure of
   * the former doesn't prevent the latter.
   *
   * @note The http instrumentation runs hooks through safeExecuteInTheMiddle(),
   * so the configured one can't throw into the application either.
   */
  private composeHook<A extends unknown[]>(
    configured: ((...args: A) => void) | undefined,
    own: (...args: A) => void,
  ): Hook<A> {
    const hook: Hook<A> = (...args) => {
      runSafely(this._diag, () => own(...args))
      configured?.(...args)
    }
    hook[kConfiguredHook] = configured
    return hook
  }

  private getModuleShim(): ModuleShim {
    return {
      wrap: (target, name, wrapper) => {
        this._wrap(target, name, wrapper)
      },
      unwrap: (target, name) => {
        this._unwrap(target, name)
      },
      diag: this._diag,
    }
  }
}

function nameXrpcSpan(
  span: Span,
  request: ClientRequest | IncomingMessage,
): void {
  const method = request.method
  if (!method || !XRPC_HTTP_METHODS.has(method)) return

  const client = isClientRequest(request)
  const lxm = extractUrlXrpcMethodName(client ? request.path : request.url)
  if (!lxm) return

  // @NOTE Spans can have the requested method, whatever its cardinality
  const proxy = client
    ? request.getHeader('atproto-proxy')
    : request.headers['atproto-proxy']

  span.updateName(`${method} /xrpc/${lxm}`)
  span.setAttribute(ATTR_HTTP_ROUTE, `/xrpc/${lxm}`)
  span.setAttribute(ATTR_XRPC_METHOD, lxm)
  span.setAttribute(ATTR_XRPC_PROXIED, !!proxy)
  if (proxy) span.setAttribute(ATTR_XRPC_PROXY, proxy)
}

/** The hook as configured, if `hook` is one this instrumentation composed. */
function configuredHook<A extends unknown[]>(
  hook: Hook<A> | undefined,
): Hook<A> | undefined {
  return hook && kConfiguredHook in hook ? hook[kConfiguredHook] : hook
}

// @NOTE Duck-typed rather than using instanceof, to avoid importing "node:http"
// from here (it must not be loaded before being instrumented).
function isServerResponse(response: object): response is ServerResponse {
  return 'req' in response && 'writeHead' in response
}

function isClientRequest(
  request: IncomingMessage | ClientRequest,
): request is ClientRequest {
  // @NOTE express gives incoming requests a "path" getter, which makes them
  // look like a ClientRequest. This check helps differentiate them.
  return 'path' in request && typeof request.getHeader === 'function'
}
