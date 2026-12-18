import {
  InstrumentationBase,
  type InstrumentationConfig,
  InstrumentationNodeModuleDefinition,
  isWrapped,
} from '@opentelemetry/instrumentation'
import type { XrpcClient } from '@atproto/xrpc'
import { PACKAGE_VERSION } from './utils.js'
import {
  type XrpcClientModuleShim,
  safely,
  traceXrpcCall,
} from './xrpc-call.js'

/**
 * Traces the XRPC calls made with the `XrpcClient` of `@atproto/xrpc` (and the
 * clients built on it, e.g. the `Agent` of `@atproto/api`): each gets a client
 * span named after its method, with `xrpc.method`.
 */
export class XrpcInstrumentation extends InstrumentationBase {
  constructor(config: InstrumentationConfig = {}) {
    super('@atproto-labs/opentelemetry-node/xrpc', PACKAGE_VERSION, config)
  }

  protected override init() {
    return [createXrpcModuleDefinition(this.getModuleShim())]
  }

  private getModuleShim(): XrpcClientModuleShim {
    return {
      wrap: (target, name, wrapper) => {
        this._wrap(target, name, wrapper)
      },
      unwrap: (target, name) => {
        this._unwrap(target, name)
      },
      diag: this._diag,
      traceCall: (call, fn, getFailure) =>
        traceXrpcCall(this.tracer, call, fn, getFailure),
    }
  }
}

/** The versions of `@atproto/xrpc` with an `XrpcClient` */
export const XRPC_SUPPORTED_VERSIONS = ['>=0.6.0 <1']

/** The parts of "@atproto/xrpc" the patch uses */
type XrpcExports = { XrpcClient?: typeof XrpcClient }

/**
 * Patches `@atproto/xrpc`, when the service uses it, to trace the calls of its
 * `XrpcClient`.
 */
export function createXrpcModuleDefinition(
  shim: XrpcClientModuleShim,
): InstrumentationNodeModuleDefinition {
  return new InstrumentationNodeModuleDefinition(
    '@atproto/xrpc',
    XRPC_SUPPORTED_VERSIONS,
    (moduleExports: XrpcExports) => {
      const prototype = moduleExports.XrpcClient?.prototype
      if (typeof prototype?.call !== 'function') {
        shim.diag.warn(
          'Unsupported version of @atproto/xrpc: XRPC calls will not be traced',
        )
      } else if (!isWrapped(prototype.call)) {
        shim.wrap(
          prototype,
          'call',
          (original) =>
            function (this: XrpcClient, ...args: Parameters<typeof original>) {
              const [nsid] = args
              const call = safely(shim.diag, () =>
                typeof nsid === 'string' ? { nsid } : undefined,
              )
              if (!call) return original.apply(this, args)
              return shim.traceCall(call, () => original.apply(this, args))
            },
        )
      }
      return moduleExports
    },
    (moduleExports?: XrpcExports) => {
      const prototype = moduleExports?.XrpcClient?.prototype
      if (prototype && isWrapped(prototype.call)) {
        shim.unwrap(prototype, 'call')
      }
    },
  )
}
