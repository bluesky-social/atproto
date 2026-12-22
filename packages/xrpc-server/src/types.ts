import type { IncomingMessage } from 'node:http'
import { Readable } from 'node:stream'
import type { NextFunction, Request, Response } from 'express'
import type { JsonToLexOptions } from '@atproto/lex-json'
import { l } from '@atproto/lex-schema'
import type { ErrorResult, XRPCError } from './errors.js'
import type {
  CalcKeyFn,
  CalcPointsFn,
  RateLimiterErrorHandler,
  RateLimiterI,
} from './rate-limiter.js'
import type { Overwrite } from './util.js'

export type Awaitable<T> = T | Promise<T>

export type CatchallHandler = (
  req: Request,
  res: Response,
  next: NextFunction,
) => unknown

export type Options = {
  validateResponse?: boolean
  catchall?: CatchallHandler
  payload?: RouteOptions
  rateLimits?: {
    creator: RateLimiterCreator<HandlerContext>
    global?: ServerRateLimitDescription<HandlerContext>[]
    shared?: ServerRateLimitDescription<HandlerContext>[]
    bypass?: (ctx: HandlerContext) => boolean
    /**
     * Skip route-specific rate limits that don't define their own `calcKey`,
     * and so would otherwise be keyed on the client IP. Useful when an
     * upstream proxy already enforces per-IP limits. Shared and global rate
     * limits are not affected.
     */
    skipDefaultKeyedRouteLimits?: boolean
  }
  /**
   * By default, errors are converted to {@link XRPCError} using
   * {@link XRPCError.fromError} before being rendered. If method handlers throw
   * error objects that are not properly rendered in the HTTP response, this
   * function can be used to properly convert them to {@link XRPCError}. The
   * provided function will typically fallback to the default error conversion
   * (`return XRPCError.fromError(err)`) if the error is not recognized.
   *
   * @note This function should not throw errors.
   */
  errorParser?: (err: unknown) => XRPCError
}

export type UndecodedParams = Request['query']

export type Primitive = string | number | boolean
export type Params = { [P in string]?: undefined | Primitive | Primitive[] }

export type HandlerInput = {
  encoding: string
  body: unknown
}

export type AuthResult = {
  credentials: unknown
  artifacts?: unknown
}

export const headersSchema = l.dict(l.string(), l.string())

export type Headers = l.Infer<typeof headersSchema>

export const handlerSuccess = l.object({
  encoding: l.string(),
  body: l.unknown(),
  headers: l.optional(headersSchema),
})

export type HandlerSuccess = l.Infer<typeof handlerSuccess>

export const handlerPipeThroughBuffer = l.object({
  encoding: l.string(),
  buffer: l.custom(
    (v): v is Buffer => v instanceof Buffer,
    'Expected a Buffer',
  ),
  headers: l.optional(headersSchema),
})

export type HandlerPipeThroughBuffer = l.Infer<typeof handlerPipeThroughBuffer>

export const handlerPipeThroughStream = l.object({
  encoding: l.string(),
  stream: l.custom(
    (v): v is Readable => v instanceof Readable,
    'Expected a Readable stream',
  ),
  headers: l.optional(headersSchema),
})

export type HandlerPipeThroughStream = l.Infer<typeof handlerPipeThroughStream>

export const handlerPipeThrough = l.union([
  handlerPipeThroughBuffer,
  handlerPipeThroughStream,
])

export type HandlerPipeThrough = l.Infer<typeof handlerPipeThrough>

/** An HTTP redirect that bypasses Lexicon response body validation. */
export type HandlerRedirect = {
  status: 301 | 302 | 303 | 307 | 308
  location: string
  headers?: Headers
}

export type Auth = void | AuthResult
export type Input = void | HandlerInput
export type Output =
  void | HandlerSuccess | HandlerPipeThrough | HandlerRedirect | ErrorResult

export type AuthVerifier<C, A extends AuthResult = AuthResult> =
  ((ctx: C) => Awaitable<A | ErrorResult>) | ((ctx: C) => Awaitable<A>)

export type MethodAuthContext<P extends Params = Params> = {
  params: P
  req: Request
  res: Response
}

export type MethodAuthVerifier<
  A extends AuthResult = AuthResult,
  P extends Params = Params,
> = AuthVerifier<MethodAuthContext<P>, A>

export type HandlerContext<
  A extends Auth = Auth,
  P extends Params = Params,
  I extends Input = Input,
> = MethodAuthContext<P> & {
  auth: A
  input: I
  signal: AbortSignal
  resetRouteRateLimits: () => Promise<void>
}

export type MethodHandler<
  A extends Auth = Auth,
  P extends Params = Params,
  I extends Input = Input,
  O extends Output = Output,
> = (
  ctx: HandlerContext<A, P, I>,
) => Awaitable<O | HandlerPipeThrough | HandlerRedirect>

export type RateLimiterCreator<T extends HandlerContext = HandlerContext> = <
  C extends T = T,
>(opts: {
  keyPrefix: string
  durationMs: number
  points: number
  calcKey: CalcKeyFn<C>
  calcPoints: CalcPointsFn<C>
  failClosed?: boolean
  onError?: RateLimiterErrorHandler<C>
}) => RateLimiterI<C>

export type ServerRateLimitDescription<
  C extends HandlerContext = HandlerContext,
> = {
  name: string
  durationMs: number
  points: number
  calcKey?: CalcKeyFn<C>
  calcPoints?: CalcPointsFn<C>
  failClosed?: boolean
}

export type SharedRateLimitOpts<C extends HandlerContext = HandlerContext> = {
  name: string
  calcKey?: CalcKeyFn<C>
  calcPoints?: CalcPointsFn<C>
}

export type RouteRateLimitOpts<C extends HandlerContext = HandlerContext> = {
  durationMs: number
  points: number
  calcKey?: CalcKeyFn<C>
  calcPoints?: CalcPointsFn<C>
  failClosed?: boolean
}

export type RateLimitOpts<C extends HandlerContext = HandlerContext> =
  SharedRateLimitOpts<C> | RouteRateLimitOpts<C>

export function isSharedRateLimitOpts<
  C extends HandlerContext = HandlerContext,
>(opts: RateLimitOpts<C>): opts is SharedRateLimitOpts<C> {
  return typeof opts['name'] === 'string'
}

export type RouteOptions = {
  blobLimit?: number
  jsonLimit?: number
  textLimit?: number
  paramsParseLoose?: boolean
  /**
   * Options used to decode (`jsonToLex`) and validate (`schema.parse`) JSON
   * request payloads. Only supported by routes registered with `server.add()`.
   */
  inputProcessingOptions?: Overwrite<
    JsonToLexOptions & l.ParseOptions,
    {
      // @NOTE JsonToLexOptions and l.ParseOptions both have a "strict"
      // property, with different defaults. Both are kept when unset.
      /**
       * Applies to both decoding and validation when set. When unset, JSON
       * decoding uses lenient limits (`false`) while schema validation stays
       * strict (`true`).
       */
      strict?: boolean
    }
  >
}

export type MethodAuth<
  A extends Auth = Auth,
  P extends Params = Params,
> = MethodAuthVerifier<Extract<A, AuthResult>, P>

export type MethodRateLimit<
  A extends Auth = Auth,
  P extends Params = Params,
  I extends Input = Input,
> =
  | RateLimitOpts<HandlerContext<A, P, I>>
  | RateLimitOpts<HandlerContext<A, P, I>>[]

export type MethodConfig<
  A extends Auth = Auth,
  P extends Params = Params,
  I extends Input = Input,
  O extends Output = Output,
> = {
  handler: MethodHandler<A, P, I, O>
  auth?: MethodAuth<A, P>
  opts?: RouteOptions
  rateLimit?: MethodRateLimit<A, P, I>
}

export type MethodConfigWithAuth<
  A extends Auth = Auth,
  P extends Params = Params,
  I extends Input = Input,
  O extends Output = Output,
> = {
  handler: MethodHandler<A, P, I, O>
  auth: MethodAuth<A, P>
  opts?: RouteOptions
  rateLimit?: MethodRateLimit<A, P, I>
}

export type MethodConfigOrHandler<
  A extends Auth = Auth,
  P extends Params = Params,
  I extends Input = Input,
  O extends Output = Output,
> = MethodHandler<A, P, I, O> | MethodConfig<A, P, I, O>

export type StreamAuthContext<P extends Params = Params> = {
  params: P
  req: IncomingMessage
}

export type LexMethodParams<M extends l.Procedure | l.Query | l.Subscription> =
  l.InferMethodParams<M>

export type LexMethodInput<M extends l.Procedure | l.Query> =
  l.InferParsedMethodInput<M, Readable>

export type LexMethodOutput<M extends l.Procedure | l.Query> =
  l.InferMethodOutput<M, Readable> extends undefined
    ? l.InferMethodOutput<M, Uint8Array | Readable> | void
    : l.InferMethodOutput<M, Uint8Array | Readable>

export type LexMethodMessage<M extends l.Subscription> = l.InferMethodMessage<M>

export type LexMethodHandler<
  M extends l.Procedure | l.Query,
  A extends Auth = Auth,
> = MethodHandler<A, LexMethodParams<M>, LexMethodInput<M>, LexMethodOutput<M>>

export type LexMethodConfig<
  M extends l.Procedure | l.Query,
  A extends Auth = Auth,
> = MethodConfig<A, LexMethodParams<M>, LexMethodInput<M>, LexMethodOutput<M>>

export type LexSubscriptionHandler<
  M extends l.Subscription,
  A extends Auth = Auth,
> = StreamHandler<
  Extract<A, AuthResult>,
  LexMethodParams<M>,
  LexMethodMessage<M>
>

export type LexSubscriptionConfig<
  M extends l.Subscription,
  A extends Auth = Auth,
> = StreamConfig<A, LexMethodParams<M>, LexMethodMessage<M>>

export type StreamAuthVerifier<
  A extends AuthResult = AuthResult,
  P extends Params = Params,
> = AuthVerifier<StreamAuthContext<P>, A>

export type StreamContext<
  A extends Auth = Auth,
  P extends Params = Params,
> = StreamAuthContext<P> & {
  auth: A
  signal: AbortSignal
}

export type StreamHandler<
  A extends Auth = Auth,
  P extends Params = Params,
  O = unknown,
> = (ctx: StreamContext<A, P>) => AsyncIterable<O>

export type StreamConfig<
  A extends Auth = Auth,
  P extends Params = Params,
  O = unknown,
> = {
  auth?: StreamAuthVerifier<Extract<A, AuthResult>, P>
  handler: StreamHandler<A, P, O>
}

export type StreamConfigOrHandler<
  A extends Auth = Auth,
  P extends Params = Params,
  O = unknown,
> = StreamHandler<A, P, O> | StreamConfig<A, P, O>

export function isHandlerSuccess(output: Output): output is HandlerSuccess {
  // We only need to discriminate between possible Output values
  return (
    output != null &&
    'body' in output && // body is non optional (contrary to what type inference may suggest)
    'encoding' in output &&
    // Allows using objects that extends HandlerSuccess with a "status" field as
    // output, as long as the status is < 400, in order to avoid being confused
    // with ErrorResult objects.
    (!('status' in output) ||
      output.status == null ||
      Number(output.status) < 400)
  )
}

export function isHandlerRedirect(output: Output): output is HandlerRedirect {
  return (
    output != null &&
    'location' in output &&
    typeof output.location === 'string' &&
    [301, 302, 303, 307, 308].includes(output.status)
  )
}

export function isHandlerPipeThroughBuffer(
  output: Output,
): output is HandlerPipeThroughBuffer {
  // We only need to discriminate between possible Output values
  return output != null && 'buffer' in output && output['buffer'] !== undefined
}

export function isHandlerPipeThroughStream(
  output: Output,
): output is HandlerPipeThroughStream {
  // We only need to discriminate between possible Output values
  return output != null && 'stream' in output && output['stream'] !== undefined
}
