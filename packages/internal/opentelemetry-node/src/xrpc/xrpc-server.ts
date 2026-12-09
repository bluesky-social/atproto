import type { EventEmitter } from 'node:events'
import type { DiagLogger } from '@opentelemetry/api'
import {
  InstrumentationNodeModuleDefinition,
  isWrapped,
} from '@opentelemetry/instrumentation'
import type { XrpcInput, XrpcOutput } from '../conventions.js'
import type {
  CreateHandlerInternal,
  Handler,
  InputVerifier,
  ModuleShim,
  OutputGuards,
  XrpcServerExports,
} from './internal-types.js'
import { getXrpcRequestState } from './request-state.js'
import { runSafely } from './utils.js'

/**
 * Positions of the arguments of `Server.createHandlerInternal()`, through
 * which all query and procedure handlers of `@atproto/xrpc-server` are built:
 * `(authVerifier, paramsVerifier, inputVerifier, routeLimiter, handler,
 * validateResOutput)`.
 */
const CREATE_HANDLER_INTERNAL_ARITY = 6
const INPUT_VERIFIER_ARG = 2
const HANDLER_ARG = 4

/**
 * The versions of `@atproto/xrpc-server` whose `createHandlerInternal()` has
 * the arguments described above.
 */
export const XRPC_SERVER_SUPPORTED_VERSIONS = ['>=0.10.15 <1']

/**
 * Patches `@atproto/xrpc-server`, when the service uses it, to set the
 * `xrpc.input` and `xrpc.output` of the XRPC server metrics, and to watch the
 * output streams of its methods for server-side failures.
 *
 * @note The wrappers do nothing for requests that have no XRPC request state,
 * i.e. that the http instrumentation didn't see.
 */
export function createXrpcServerModuleDefinition(
  shim: ModuleShim,
): InstrumentationNodeModuleDefinition {
  return new InstrumentationNodeModuleDefinition(
    '@atproto/xrpc-server',
    XRPC_SERVER_SUPPORTED_VERSIONS,
    (moduleExports: XrpcServerExports) => {
      const prototype = moduleExports.Server?.prototype
      const guards = getOutputGuards(moduleExports)
      if (
        !prototype ||
        !guards ||
        typeof prototype.createHandlerInternal !== 'function' ||
        prototype.createHandlerInternal.length !== CREATE_HANDLER_INTERNAL_ARITY
      ) {
        // @NOTE A conditional patch, which the diag logging of the base class
        // doesn't cover
        shim.diag.warn(
          'Unsupported version of @atproto/xrpc-server: XRPC inputs and outputs will not be recorded',
        )
      } else if (!isWrapped(prototype.createHandlerInternal)) {
        shim.wrap(prototype, 'createHandlerInternal', (original) =>
          patchCreateHandlerInternal(original, guards, shim.diag),
        )
      }
      return moduleExports
    },
    (moduleExports?: XrpcServerExports) => {
      const prototype = moduleExports?.Server?.prototype
      if (prototype && isWrapped(prototype.createHandlerInternal)) {
        shim.unwrap(prototype, 'createHandlerInternal')
      }
    },
  )
}

function getOutputGuards(
  moduleExports: XrpcServerExports,
): OutputGuards | undefined {
  const {
    isHandlerSuccess,
    isHandlerPipeThroughBuffer,
    isHandlerPipeThroughStream,
  } = moduleExports
  if (
    typeof isHandlerSuccess === 'function' &&
    typeof isHandlerPipeThroughBuffer === 'function' &&
    typeof isHandlerPipeThroughStream === 'function'
  ) {
    return {
      isHandlerSuccess,
      isHandlerPipeThroughBuffer,
      isHandlerPipeThroughStream,
    }
  }
  return undefined
}

/**
 * Wraps the input verifier and the handler that `createHandlerInternal()`
 * builds a request handler from.
 *
 * @note Handlers are built when methods are registered, so this only applies
 * to methods registered after the instrumentation was enabled.
 */
function patchCreateHandlerInternal(
  original: CreateHandlerInternal,
  guards: OutputGuards,
  diag: DiagLogger,
): CreateHandlerInternal {
  return function (this: unknown, ...args: unknown[]) {
    const inputVerifier = args[INPUT_VERIFIER_ARG]
    if (typeof inputVerifier === 'function') {
      args[INPUT_VERIFIER_ARG] = wrapInputVerifier(
        inputVerifier as InputVerifier,
        diag,
      )
    }
    const handler = args[HANDLER_ARG]
    if (typeof handler === 'function') {
      args[HANDLER_ARG] = wrapHandler(handler as Handler, guards, diag)
    }
    return original.apply(this, args)
  }
}

// @NOTE The wrappers return what the functions they wrap return, and their
// own failures are logged, never thrown.

function wrapInputVerifier(
  inputVerifier: InputVerifier,
  diag: DiagLogger,
): InputVerifier {
  return async (req, res) => {
    const input = await inputVerifier(req, res)
    runSafely(diag, () => {
      const state = getXrpcRequestState(req)
      if (state) state.input = classifyInput(input)
    })
    return input
  }
}

function wrapHandler(
  handler: Handler,
  guards: OutputGuards,
  diag: DiagLogger,
): Handler {
  return async (ctx) => {
    const state = getXrpcRequestState(ctx.req)
    if (!state) return handler(ctx)

    let output: unknown
    try {
      output = await handler(ctx)
    } catch (err) {
      state.output = 'error'
      throw err
    }

    runSafely(diag, () => {
      const [kind, stream] = classifyOutput(output, guards)
      state.output = kind
      if (stream) state.monitorOutputStream(stream)
    })
    return output
  }
}

function classifyInput(input: unknown): XrpcInput {
  if (input == null) return 'none'
  const { body } = input as { body?: unknown }
  return isStream(body) ? 'stream' : 'buffered'
}

/**
 * Classifies a handler's output the way `createHandlerInternal()` sends it.
 * The stream the response is piped from (if any) comes second.
 */
function classifyOutput(
  output: unknown,
  guards: OutputGuards,
): [XrpcOutput, EventEmitter?] {
  if (!output) return ['empty']
  if (guards.isHandlerPipeThroughStream(output)) {
    const { stream } = output as { stream: unknown }
    return ['stream', isStream(stream) ? stream : undefined]
  }
  if (guards.isHandlerPipeThroughBuffer(output)) return ['buffered']
  if (guards.isHandlerSuccess(output)) {
    const { body } = output as { body: unknown }
    return isStream(body) ? ['stream', body] : ['buffered']
  }
  // An ErrorResult
  return ['error']
}

// @NOTE Duck-typed: the stream may come from another realm or package
function isStream(value: unknown): value is EventEmitter {
  return (
    value != null &&
    typeof value === 'object' &&
    typeof (value as { pipe?: unknown }).pipe === 'function' &&
    typeof (value as { on?: unknown }).on === 'function'
  )
}
