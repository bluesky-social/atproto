import type { EventEmitter } from 'node:events'
import type { IncomingMessage } from 'node:http'
import {
  InstrumentationBase,
  type InstrumentationConfig,
  type InstrumentationModuleDefinition,
  InstrumentationNodeModuleDefinition,
  isWrapped,
} from '@opentelemetry/instrumentation'
import type { XrpcInput, XrpcOutput } from '../conventions.js'
import { getXrpcRequestState } from '../xrpc-request.js'

// @NOTE The parts of "@atproto/xrpc-server" used here, typed loosely: this
// package doesn't depend on it, and supports any version that has them.
type OutputGuard = (output: unknown) => boolean
type XrpcServerExports = {
  Server?: { prototype: XrpcServerPrototype }
  isHandlerSuccess?: OutputGuard
  isHandlerPipeThroughBuffer?: OutputGuard
  isHandlerPipeThroughStream?: OutputGuard
}
type XrpcServerPrototype = { createHandlerInternal: CreateHandlerInternal }
type CreateHandlerInternal = (this: unknown, ...args: unknown[]) => unknown
type InputVerifier = (req: IncomingMessage, res: unknown) => Promise<unknown>
type HandlerContext = { req: IncomingMessage }
type Handler = (ctx: HandlerContext) => unknown
type OutputGuards = {
  isHandlerSuccess: OutputGuard
  isHandlerPipeThroughBuffer: OutputGuard
  isHandlerPipeThroughStream: OutputGuard
}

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
 * Sets the `xrpc.input` and `xrpc.output` of the XRPC server metrics (see
 * XrpcMetricsOptions) from the XRPC methods of `@atproto/xrpc-server`, and
 * watches their output streams for server-side failures.
 *
 * @note Does nothing for requests that have no XRPC request state, i.e. when
 * the XRPC server metrics are disabled.
 */
export class XrpcServerInstrumentation extends InstrumentationBase {
  constructor(config: InstrumentationConfig = {}) {
    super('@atproto-labs/opentelemetry-node/xrpc-server', '1.0.0', config)
  }

  protected init(): InstrumentationModuleDefinition[] {
    return [
      new InstrumentationNodeModuleDefinition(
        '@atproto/xrpc-server',
        ['*'],
        (moduleExports: XrpcServerExports) => {
          const prototype = moduleExports.Server?.prototype
          const guards = getOutputGuards(moduleExports)
          if (
            !prototype ||
            !guards ||
            typeof prototype.createHandlerInternal !== 'function' ||
            prototype.createHandlerInternal.length !==
              CREATE_HANDLER_INTERNAL_ARITY
          ) {
            this._diag.warn(
              'Unsupported version of @atproto/xrpc-server: XRPC inputs and outputs will not be recorded',
            )
          } else if (!isWrapped(prototype.createHandlerInternal)) {
            this._wrap(prototype, 'createHandlerInternal', (original) =>
              patchCreateHandlerInternal(original, guards),
            )
          }
          return moduleExports
        },
        (moduleExports?: XrpcServerExports) => {
          const prototype = moduleExports?.Server?.prototype
          if (prototype && isWrapped(prototype.createHandlerInternal)) {
            this._unwrap(prototype, 'createHandlerInternal')
          }
        },
      ),
    ]
  }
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
): CreateHandlerInternal {
  return function (this: unknown, ...args: unknown[]) {
    const inputVerifier = args[INPUT_VERIFIER_ARG]
    if (typeof inputVerifier === 'function') {
      args[INPUT_VERIFIER_ARG] = wrapInputVerifier(
        inputVerifier as InputVerifier,
      )
    }
    const handler = args[HANDLER_ARG]
    if (typeof handler === 'function') {
      args[HANDLER_ARG] = wrapHandler(handler as Handler, guards)
    }
    return original.apply(this, args)
  }
}

function wrapInputVerifier(inputVerifier: InputVerifier): InputVerifier {
  return async (req, res) => {
    const input = await inputVerifier(req, res)
    const state = getXrpcRequestState(req)
    if (state) state.input = classifyInput(input)
    return input
  }
}

function wrapHandler(handler: Handler, guards: OutputGuards): Handler {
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

    const [kind, stream] = classifyOutput(output, guards)
    state.output = kind
    if (stream) state.monitorOutputStream(stream)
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
