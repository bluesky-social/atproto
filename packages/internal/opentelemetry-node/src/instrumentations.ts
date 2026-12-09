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
import { PinoInstrumentation } from '@opentelemetry/instrumentation-pino'
import { RuntimeNodeInstrumentation } from '@opentelemetry/instrumentation-runtime-node'
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici'
import { ATTR_XRPC_METHOD } from './conventions.js'
import {
  XrpcHttpInstrumentation,
  extractUrlXrpcMethodName,
} from './instrumentations/xrpc-http-instrumentation.js'
import { XrpcServerInstrumentation } from './instrumentations/xrpc-server-instrumentation.js'
import type { XrpcMetricsOptions } from './instrumentations/xrpc-server-metrics.js'
import { XrpcUpstreamInstrumentation } from './instrumentations/xrpc-upstream-instrumentation.js'

export type BuildInstrumentationsOptions =
  DefaultAtprotoInstrumentationsOptions & {
    instrumentations?: Instrumentation[]
  }

export function buildInstrumentations(options: BuildInstrumentationsOptions) {
  const instrumentations = [
    ...getDefaultAtprotoInstrumentations(options),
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

type DefaultAtprotoInstrumentationsOptions = {
  xrpcMethods?: Iterable<string>
  /**
   * Enables the XRPC server metrics (`xrpc.server.*`). Off by default.
   *
   * @see {@link XrpcMetricsOptions}
   */
  xrpcMetrics?: XrpcMetricsOptions
}

/**
 * Default instrumentations for atproto Node.js services. Includes the runtime,
 * HTTP, Express, Undici, and Pino instrumentations, with XRPC-specific span
 * naming and attributes.
 *
 * @note Not using getNodeAutoInstrumentations: it pulls in many
 * instrumentations we don't need, with no easy way to filter them out.
 */
function getDefaultAtprotoInstrumentations(
  options?: DefaultAtprotoInstrumentationsOptions,
): Instrumentation[] {
  return [
    new RuntimeNodeInstrumentation({
      captureUncaughtException: true,
    }),
    new XrpcHttpInstrumentation({
      xrpcMethods: options?.xrpcMethods,
      xrpcMetrics: options?.xrpcMetrics,
    }),
    ...(options?.xrpcMetrics
      ? [new XrpcServerInstrumentation(), new XrpcUpstreamInstrumentation()]
      : []),
    new ExpressInstrumentation({
      ignoreLayersType: [ExpressLayerType.MIDDLEWARE],
    }),
    new UndiciInstrumentation({
      requestHook: (span, request) => {
        const lxm = extractUrlXrpcMethodName(request.path)
        if (!lxm) return // Not an XRPC request

        span.setAttribute(ATTR_XRPC_METHOD, lxm)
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
