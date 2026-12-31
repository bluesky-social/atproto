import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  type Instrumentation,
  InstrumentationBase,
} from '@opentelemetry/instrumentation'
import {
  ExpressInstrumentation,
  ExpressLayerType,
} from '@opentelemetry/instrumentation-express'
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http'
import { PinoInstrumentation } from '@opentelemetry/instrumentation-pino'
import { RuntimeNodeInstrumentation } from '@opentelemetry/instrumentation-runtime-node'
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici'
import { createUntrustedDestinationHooks } from './untrusted-destination.js'
import { setXrpcProxyAttribute } from './xrpc/client-proxy.js'
import { LexRpcInstrumentation } from './xrpc/lex-rpc-instrumentation.js'
import { setGenericXrpcRoute } from './xrpc/routes.js'
import { XrpcInstrumentation } from './xrpc/xrpc-instrumentation.js'
import { XrpcServerInstrumentation } from './xrpc/xrpc-server-instrumentation.js'

export type BuildInstrumentationsOptions = {
  instrumentations?: Instrumentation[]
}

export function buildInstrumentations(options: BuildInstrumentationsOptions) {
  const instrumentations = [
    ...getDefaultAtprotoInstrumentations(),
    ...(options.instrumentations ?? []),
  ]
  assertSharedInstrumentationBase(instrumentations)
  return instrumentations
}

export class InstrumentationMismatchError extends Error {
  name = 'InstrumentationMismatchError'
}

/**
 * import-in-the-middle only hooks the ESM imports of modules targeted by
 * instrumentations built on the same `@opentelemetry/instrumentation` copy as
 * this package (see `setup()`). Instrumentations built on another copy
 * would silently miss them.
 */
function assertSharedInstrumentationBase(instrumentations: Instrumentation[]) {
  const foreign = instrumentations.filter(
    (i) => !(i instanceof InstrumentationBase) && 'getModuleDefinitions' in i,
  )
  if (foreign.length) {
    const names = foreign.map((i) => `"${i.instrumentationName}"`).join(', ')
    throw new InstrumentationMismatchError(
      `Instrumentation(s) ${names} use a different copy of @opentelemetry/instrumentation than @atproto-labs/opentelemetry-node, so ESM imports of the modules they target would not be instrumented. Make them resolve the same @opentelemetry/instrumentation (e.g. with a package manager override), or use instrumentations built on it.`,
    )
  }
}

/**
 * The modules `instrumentations` target, in the form import-in-the-middle's
 * `include` option accepts (it rejects absolute paths, but not file URLs).
 *
 * @note getModuleDefinitions() re-runs the instrumentation's `init()` rather
 * than returning the definitions it enabled, so the names match the ones it
 * hooks only as long as `init()` is deterministic.
 */
export function getInstrumentedModules(
  instrumentations: Instrumentation[],
): string[] {
  return instrumentations.flatMap((i) =>
    i instanceof InstrumentationBase
      ? i
          .getModuleDefinitions()
          .map(({ name }) =>
            isAbsolute(name) ? pathToFileURL(name).href : name,
          )
      : [],
  )
}

/**
 * Default instrumentations for atproto Node.js services. Includes the runtime,
 * HTTP, Express, Undici, and Pino instrumentations, and the instrumentations
 * of the XRPC server and clients.
 *
 * @note Not using getNodeAutoInstrumentations: it pulls in many
 * instrumentations we don't need, with no easy way to filter them out.
 */
function getDefaultAtprotoInstrumentations(): Instrumentation[] {
  // @NOTE Subscribed for the life of the process, like the instrumentations
  const untrustedDestinations = createUntrustedDestinationHooks()

  return [
    new RuntimeNodeInstrumentation({
      captureUncaughtException: true,
    }),
    new HttpInstrumentation({
      // Gives the XRPC requests nothing routed a generic route, which names
      // their spans
      responseHook: setGenericXrpcRoute,
    }),
    // @NOTE Even with `xrpcMetrics: false`, which only drops the metrics (see
    // buildViews()): it also records XRPC spans, span attributes and routes.
    new XrpcServerInstrumentation(),
    new XrpcInstrumentation(),
    new LexRpcInstrumentation(),
    new ExpressInstrumentation({
      ignoreLayersType: [ExpressLayerType.MIDDLEWARE],
    }),
    new UndiciInstrumentation({
      // Reports the hosts users choose as `_OTHER` on the client metric
      startSpanHook: untrustedDestinations.startSpanHook,
      requestHook: (span, request) => {
        untrustedDestinations.requestHook(span, request)
        // Gives the requests sent to be proxied their `xrpc.proxy`
        setXrpcProxyAttribute(span, request)
      },
    }),
    // @NOTE Keep log correlation (trace_id/span_id injected into pino records)
    // but disable log sending: it JSON.parse()s every record on the main thread
    // and would forward all subsystems indiscriminately. Events we actually want
    // in the OTEL stack go through the Logs API explicitly (see each service's
    // events.ts).
    new PinoInstrumentation({
      disableLogSending: true,
    }),
  ]
}
