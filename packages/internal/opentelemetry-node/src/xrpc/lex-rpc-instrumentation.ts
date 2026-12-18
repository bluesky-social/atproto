import {
  InstrumentationBase,
  type InstrumentationConfig,
  InstrumentationNodeModuleDefinition,
  isWrapped,
} from '@opentelemetry/instrumentation'
import type {
  XrpcFailure,
  XrpcOptions,
  XrpcResult,
  XrpcStreamResult,
} from '@atproto/lex-rpc'
import type { Main, Procedure, Query } from '@atproto/lex-schema'
import { PACKAGE_VERSION } from './utils.js'
import {
  type XrpcCall,
  type XrpcClientModuleShim,
  safely,
  traceXrpcCall,
} from './xrpc-call.js'

/**
 * Traces the XRPC calls made with `@atproto/lex-rpc` (including those of the
 * `Client` of `@atproto/lex-client`, which makes them through it): each gets
 * a client span named after its method, with `xrpc.method`.
 */
export class LexRpcInstrumentation extends InstrumentationBase {
  constructor(config: InstrumentationConfig = {}) {
    super('@atproto-labs/opentelemetry-node/lex-rpc', PACKAGE_VERSION, config)
  }

  protected override init() {
    return [createLexRpcModuleDefinition(this.getModuleShim())]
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

export const LEX_RPC_SUPPORTED_VERSIONS = ['>=0.0.1 <1']

/**
 * The functions of `@atproto/lex-rpc` that make XRPC calls. Those whose name
 * ends with "Safe" return failures rather than throwing them.
 *
 * @note They call each other through local bindings, which patching their
 * exports doesn't affect, so a call gets only one span.
 */
const LEX_RPC_FUNCTIONS = [
  'xrpc',
  'xrpcSafe',
  'xrpcStream',
  'xrpcStreamSafe',
] as const

/**
 * The functions of "@atproto/lex-rpc" the patch wraps, with the signature
 * their overloads share (`xrpcStream()` and `xrpcStreamSafe()` are from
 * version 0.1.0)
 */
type LexRpcExports = Partial<
  Record<(typeof LEX_RPC_FUNCTIONS)[number], LexRpcFunction>
>

type Method = Procedure | Query

/** What the functions resolve with: a response, or a failure */
type LexRpcResult = XrpcResult<Method> | XrpcStreamResult<Method>

/**
 * The signature the (overloaded) functions share, which their wrapper has
 */
type LexRpcFunction = (
  agentOpts: unknown,
  ns: Main<Method>,
  options?: XrpcOptions,
) => Promise<LexRpcResult>

/**
 * Patches `@atproto/lex-rpc`, when the service uses it, to trace its XRPC
 * calls.
 */
export function createLexRpcModuleDefinition(
  shim: XrpcClientModuleShim,
): InstrumentationNodeModuleDefinition {
  return new InstrumentationNodeModuleDefinition(
    '@atproto/lex-rpc',
    LEX_RPC_SUPPORTED_VERSIONS,
    (moduleExports: LexRpcExports) => {
      for (const name of LEX_RPC_FUNCTIONS) {
        if (typeof moduleExports[name] !== 'function') continue
        if (isWrapped(moduleExports[name])) continue
        shim.wrap(moduleExports, name, (original) =>
          // @NOTE Checked right above
          wrapLexRpcFunction(original!, shim),
        )
      }
      return moduleExports
    },
    (moduleExports?: LexRpcExports) => {
      if (!moduleExports) return
      for (const name of LEX_RPC_FUNCTIONS) {
        if (isWrapped(moduleExports[name])) shim.unwrap(moduleExports, name)
      }
    },
  )
}

function wrapLexRpcFunction(
  original: LexRpcFunction,
  shim: XrpcClientModuleShim,
): LexRpcFunction {
  return function (this: unknown, ...args) {
    const [, ns] = args
    const call = safely(shim.diag, () => getLexRpcCall(ns))
    if (!call) return original.apply(this, args)
    return shim.traceCall(
      call,
      () => original.apply(this, args),
      getResultFailure,
    )
  }
}

function getLexRpcCall(ns: Main<Method>): XrpcCall | undefined {
  // @NOTE Either the method, or its namespace (see getMain())
  const { nsid } = 'main' in ns ? ns.main : ns
  if (typeof nsid !== 'string') return undefined
  return { nsid }
}

/** The failure a call resolved with, if any (only "safe" functions do) */
function getResultFailure(result: LexRpcResult): XrpcFailure | undefined {
  return result.success ? undefined : result
}
