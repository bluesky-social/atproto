import assert from 'node:assert'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import express, {
  type Application,
  type ErrorRequestHandler,
  type Express,
  type RequestHandler,
  Router,
} from 'express'
import type { LexValue } from '@atproto/lex-data'
import { l } from '@atproto/lex-schema'
import {
  type LexXrpcProcedure,
  type LexXrpcQuery,
  type LexXrpcSubscription,
  type LexiconDoc,
  Lexicons,
  stringifyLex,
} from '@atproto/lexicon'
import {
  InternalServerError,
  InvalidRequestError,
  MethodNotImplementedError,
  XRPCError,
  excludeErrorResult,
} from './errors.js'
import log, { LOGGER_NAME } from './logger.js'
import { HttpRateLimiter } from './rate-limiter-http.js'
import {
  type CalcKeyFn,
  type CalcPointsFn,
  type RateLimiterErrorHandlerDetails,
  type RateLimiterI,
  type RateLimiterOptions,
  WrappedRateLimiter,
} from './rate-limiter.js'
import {
  ErrorFrame,
  Frame,
  MessageFrame,
  XrpcStreamServer,
} from './stream/index.js'
import {
  type Auth,
  type AuthResult,
  type AuthVerifier,
  type CatchallHandler,
  type HandlerContext,
  type Input,
  type LexMethodConfig,
  type LexMethodHandler,
  type LexMethodInput,
  type LexMethodOutput,
  type LexMethodParams,
  type LexSubscriptionConfig,
  type LexSubscriptionHandler,
  type MethodAuthContext,
  type MethodConfig,
  type MethodConfigOrHandler,
  type MethodHandler,
  type Options,
  type Output,
  type Params,
  type RouteOptions,
  type ServerRateLimitDescription,
  type StreamAuthContext,
  type StreamConfig,
  type StreamConfigOrHandler,
  type StreamContext,
  isHandlerPipeThroughBuffer,
  isHandlerPipeThroughStream,
  isHandlerRedirect,
  isHandlerSuccess,
  isSharedRateLimitOpts,
} from './types.js'
import {
  type AuthVerifierInternal,
  type InputVerifierInternal,
  type OutputVerifierInternal,
  type ParamsVerifierInternal,
  asArray,
  createLexiconInputVerifier,
  createLexiconOutputVerifier,
  createLexiconParamsVerifier,
  createSchemaInputVerifier,
  createSchemaOutputVerifier,
  createSchemaParamsVerifier,
  extractUrlNsid,
  setHeaders,
} from './util.js'

export function createServer(lexicons?: LexiconDoc[], options?: Options) {
  return new Server(lexicons, options)
}

export class Server {
  router: Express = express()
  routes: Router = Router()
  subscriptions = new Map<string, XrpcStreamServer>()
  lex = new Lexicons()
  options: Options
  globalRateLimiter?: HttpRateLimiter<HandlerContext>
  sharedRateLimiters?: Map<string, RateLimiterI<HandlerContext>>

  constructor(lexicons?: LexiconDoc[], opts: Options = {}) {
    if (lexicons) {
      this.addLexicons(lexicons)
    }
    this.router.use(this.routes)
    // A route rather than a middleware, so that express (and its
    // instrumentation) records "/xrpc/:nsid" as the route of the requests the
    // catchall serves. Registered after `this.routes`, so that methods added
    // after construction still take precedence.
    this.router.all('/xrpc/:nsid', this.catchall)
    this.router.use(invalidXrpcParamHandler)
    this.router.use(invalidXrpcPathHandler)
    this.router.use(createErrorMiddleware(opts))
    this.router.once('mount', (app: Application) => {
      this.enableStreamingOnListen(app)
    })
    this.options = opts

    if (opts.rateLimits) {
      const { global, shared, creator, bypass } = opts.rateLimits

      if (global) {
        this.globalRateLimiter = HttpRateLimiter.from(
          global.map((options) => creator(buildRateLimiterOptions(options))),
          { bypass },
        )
      }

      if (shared) {
        this.sharedRateLimiters = new Map(
          shared.map((options) => [
            options.name,
            creator(buildRateLimiterOptions(options)),
          ]),
        )
      }
    }
  }

  listen(port: number, callback?: () => void) {
    return this.router.listen(port, callback)
  }

  // handlers
  // =

  // Routes with auth
  add<M extends l.Procedure | l.Query | l.Subscription, A extends AuthResult>(
    ns: l.Main<M>,
    config: M extends l.Procedure | l.Query
      ? LexMethodConfig<M, A> & { auth: Exclude<unknown, void> }
      : M extends l.Subscription
        ? LexSubscriptionConfig<M, A> & { auth: Exclude<unknown, void> }
        : never,
  ): void
  // Routes without auth
  add<M extends l.Procedure | l.Query | l.Subscription>(
    ns: l.Main<M>,
    config: M extends l.Procedure | l.Query
      ? LexMethodConfig<M, void> | LexMethodHandler<M, void>
      : M extends l.Subscription
        ? LexSubscriptionConfig<M, void> | LexSubscriptionHandler<M, void>
        : never,
  ): void
  add<M extends l.Procedure | l.Query | l.Subscription, A extends Auth>(
    ns: l.Main<M>,
    configOfHandler: M extends l.Procedure | l.Query
      ? LexMethodConfig<M, A> | LexMethodHandler<M, A>
      : M extends l.Subscription
        ? LexSubscriptionConfig<M, A> | LexSubscriptionHandler<M, A>
        : never,
  ): void {
    const schema = l.getMain(ns)
    const config =
      typeof configOfHandler === 'function'
        ? { handler: configOfHandler }
        : configOfHandler
    switch (schema.type) {
      case 'procedure':
        return this.addProcedureSchema(
          schema,
          config as LexMethodConfig<l.Procedure, A>,
        )
      case 'query':
        return this.addQuerySchema(
          schema,
          config as LexMethodConfig<l.Query, A>,
        )
      case 'subscription':
        return this.addSubscriptionSchema(
          schema,
          config as LexSubscriptionConfig<l.Subscription, A>,
        )
      default:
        throw new TypeError(
          // @ts-expect-error should never happen
          `Unsupported schema ${schema.nsid} of type ${schema.type}`,
        )
    }
  }

  protected addProcedureSchema<M extends l.Procedure, A extends Auth>(
    schema: M,
    config: LexMethodConfig<M, A>,
  ): void {
    this.routes.get(`/xrpc/${schema.nsid}`, (req, res, next) => {
      next(
        new InvalidRequestError(
          `Incorrect HTTP method (${req.method}) expected POST`,
        ),
      )
    })
    this.routes.post(
      `/xrpc/${schema.nsid}`,
      this.createHandlerInternal<
        A,
        LexMethodParams<M>,
        LexMethodInput<M>,
        LexMethodOutput<M>
      >(
        this.createAuthVerifier(config),
        this.createSchemaParamsVerifier(schema, config.opts),
        this.createSchemaInputVerifier(schema, config.opts),
        this.createRouteRateLimiter(schema.nsid, config),
        config.handler,
        this.createSchemaOutputVerifier(schema),
      ),
    )
  }

  protected addQuerySchema<M extends l.Query, A extends Auth>(
    schema: M,
    config: LexMethodConfig<M, A>,
  ): void {
    this.routes.post(`/xrpc/${schema.nsid}`, (req, res, next) => {
      next(
        new InvalidRequestError(
          `Incorrect HTTP method (${req.method}) expected GET`,
        ),
      )
    })
    this.routes.get(
      `/xrpc/${schema.nsid}`,
      this.createHandlerInternal<
        A,
        LexMethodParams<M>,
        LexMethodInput<M>,
        LexMethodOutput<M>
      >(
        this.createAuthVerifier(config),
        this.createSchemaParamsVerifier(schema, config.opts),
        this.createSchemaInputVerifier(schema, config.opts),
        this.createRouteRateLimiter(schema.nsid, config),
        config.handler,
        this.createSchemaOutputVerifier(schema),
      ),
    )
  }

  protected addSubscriptionSchema<
    M extends l.Subscription,
    A extends Auth = void,
  >(schema: M, config: LexSubscriptionConfig<M, A>): void {
    const { handler } = config
    const messageSchema =
      this.options.validateResponse === false ? undefined : schema.message

    return this.addSubscriptionInternal(
      schema.nsid,
      this.createSchemaParamsVerifier(schema),
      this.createAuthVerifier(config),
      // Wrap the handler to validate outgoing messages if a message schema
      // is available
      messageSchema
        ? async function* (ctx) {
            for await (const item of handler(ctx)) {
              if (item instanceof Frame) {
                messageSchema.validate(item.body)
                yield item
              } else {
                yield messageSchema.validate(item)
              }
            }
          }
        : handler,
    )
  }

  method<A extends Auth = Auth>(
    nsid: string,
    configOrFn: MethodConfigOrHandler<A>,
  ): void {
    this.addMethod(nsid, configOrFn)
  }

  addMethod<A extends Auth = Auth>(
    nsid: string,
    configOrFn: MethodConfigOrHandler<A>,
  ) {
    const config =
      typeof configOrFn === 'function' ? { handler: configOrFn } : configOrFn
    if (config.opts && 'paramsParseLoose' in config.opts) {
      throw new Error(
        `paramsParseLoose is not supported with method(), use add() instead`,
      )
    }
    // @NOTE A server-wide payload.inputProcessingOptions is not rejected: it
    // only applies to the routes registered with add().
    if (config.opts && 'inputProcessingOptions' in config.opts) {
      throw new Error(
        `inputProcessingOptions is not supported with method(), use add() instead`,
      )
    }
    const def = this.lex.getDef(nsid)
    if (def?.type === 'query' || def?.type === 'procedure') {
      this.addRoute(nsid, def, config)
    } else {
      throw new Error(`Lex def for ${nsid} is not a query or a procedure`)
    }
  }

  streamMethod<A extends Auth = Auth>(
    nsid: string,
    configOrFn: StreamConfigOrHandler<A, Params>,
  ) {
    this.addStreamMethod(nsid, configOrFn)
  }

  addStreamMethod<A extends Auth = Auth>(
    nsid: string,
    configOrFn: StreamConfigOrHandler<A, Params>,
  ) {
    const config =
      typeof configOrFn === 'function' ? { handler: configOrFn } : configOrFn
    const def = this.lex.getDef(nsid)
    if (def?.type === 'subscription') {
      this.addSubscription(nsid, def, config)
    } else {
      throw new Error(`Lex def for ${nsid} is not a subscription`)
    }
  }

  // schemas
  // =

  addLexicon(doc: LexiconDoc) {
    this.lex.add(doc)
  }

  addLexicons(docs: LexiconDoc[]) {
    for (const doc of docs) {
      this.addLexicon(doc)
    }
  }

  // http
  // =

  protected async addRoute<A extends Auth = Auth>(
    nsid: string,
    def: LexXrpcQuery | LexXrpcProcedure,
    config: MethodConfig<A>,
  ) {
    const path = `/xrpc/${nsid}`
    const handler = this.createHandler(nsid, def, config)

    if (def.type === 'procedure') {
      this.routes.post(path, handler)
    } else {
      this.routes.get(path, handler)
    }
  }

  catchall: CatchallHandler = async (req, res, next) => {
    // Validate the NSID
    const nsid = extractUrlNsid(req.url)
    if (!nsid) {
      return next(new InvalidRequestError('invalid xrpc path'))
    }

    if (this.globalRateLimiter) {
      try {
        await this.globalRateLimiter.handle({
          req,
          res,
          // The rate limiter does not use the signal; supply a non-aborting one
          // to satisfy the handler context shape.
          signal: new AbortController().signal,
          auth: undefined,
          params: {},
          input: undefined,
          async resetRouteRateLimits() {},
        })
      } catch (err) {
        return next(err)
      }
    }

    // Ensure that known XRPC methods are only called with the correct HTTP
    // method.
    const def = this.lex.getDef(nsid)
    if (def) {
      const expectedMethod =
        def.type === 'procedure' ? 'POST' : def.type === 'query' ? 'GET' : null
      if (expectedMethod != null && expectedMethod !== req.method) {
        return next(
          new InvalidRequestError(
            `Incorrect HTTP method (${req.method}) expected ${expectedMethod}`,
          ),
        )
      }
    }

    if (this.options.catchall) {
      this.options.catchall.call(null, req, res, next)
    } else if (!def) {
      next(new MethodNotImplementedError())
    } else {
      next()
    }
  }

  createHandler<
    A extends Auth = Auth,
    P extends Params = Params,
    I extends Input = Input,
    O extends Output = Output,
  >(
    nsid: string,
    def: LexXrpcQuery | LexXrpcProcedure,
    cfg: MethodConfig<A, P, I, O>,
  ): RequestHandler {
    return this.createHandlerInternal<A, P, I, O>(
      this.createAuthVerifier(cfg),
      this.createLexiconParamsVerifier<P>(nsid, def),
      this.createLexiconInputVerifier<I>(nsid, def, cfg.opts),
      this.createRouteRateLimiter(nsid, cfg),
      cfg.handler,
      this.createLexiconOutputVerifier<O>(nsid, def),
    )
  }

  // @NOTE The XrpcInstrumentation of @atproto-labs/opentelemetry-node
  // patches this method by name, and wraps two of its arguments by position:
  // `inputVerifier` (3rd) and `handler` (5th). Update it along with any change
  // to this signature.
  protected createHandlerInternal<
    A extends Auth,
    P extends Params,
    I extends Input,
    O extends Output,
  >(
    authVerifier: AuthVerifierInternal<MethodAuthContext<P>, A> | null,
    paramsVerifier: ParamsVerifierInternal<P>,
    inputVerifier: InputVerifierInternal<I>,
    routeLimiter: HttpRateLimiter<HandlerContext<A, P, I>> | undefined,
    handler: MethodHandler<A, P, I, O>,
    validateResOutput: null | OutputVerifierInternal<O>,
  ): RequestHandler {
    return async function (req, res, next) {
      const controller = new AbortController()
      // Only queries (GET) are cancelled when the client disconnects.
      // Procedures may modify state, so a mid-flight abort could leave it
      // half-applied; let those run to completion.
      const onClose =
        req.method === 'GET'
          ? () => {
              if (!res.writableFinished) controller.abort()
            }
          : undefined
      if (onClose) {
        // 'close' won't replay for a late listener; if already closed, abort now.
        if (res.destroyed) onClose()
        else res.once('close', onClose)
      }
      try {
        // parse & validate params
        const params = paramsVerifier(req)

        // authenticate request
        const auth: A = authVerifier
          ? await authVerifier({ req, res, params })
          : (undefined as A)

        // parse & validate input
        const input: I = await inputVerifier(req, res)

        const ctx: HandlerContext<A, P, I> = {
          params,
          input,
          auth,
          req,
          res,
          signal: controller.signal,
          resetRouteRateLimits: async () => routeLimiter?.reset(ctx),
        }

        // handle rate limits
        if (routeLimiter) await routeLimiter.handle(ctx)

        // run the handler
        const output = (await handler(ctx)) as O

        if (!output) {
          validateResOutput?.(output)
          res.status(200)
          res.end()
        } else if (isHandlerRedirect(output)) {
          setHeaders(res, output.headers)
          res.status(output.status)
          res.setHeader('Location', output.location)
          res.end()
        } else if (isHandlerPipeThroughStream(output)) {
          setHeaders(res, output.headers)
          res.status(200)
          res.header('Content-Type', output.encoding)
          await pipeToResponse(output.stream, res)
        } else if (isHandlerPipeThroughBuffer(output)) {
          setHeaders(res, output.headers)
          res.status(200)
          res.header('Content-Type', output.encoding)
          res.end(output.buffer)
        } else if (isHandlerSuccess(output)) {
          validateResOutput?.(output)

          res.status(200)
          setHeaders(res, output.headers)

          const encoding =
            output.encoding === 'json' ? 'application/json' : output.encoding

          res.header('Content-Type', encoding)

          if (output.body instanceof Readable) {
            // The "Readable" check comes first to avoid calling "lexToJson" on
            // a stream, which would be a bug.
            await pipeToResponse(output.body, res)
          } else if (encoding === 'application/json') {
            // @NOTE using "stringifyLex" instead of
            // "JSON.stringify(lexToJson(...))" because stringifyLex handles
            // deeply nested LexValues better.
            res.header('Content-Type', `${encoding}; charset=utf-8`)
            res.send(stringifyLex(output.body))
          } else {
            res.send(
              Buffer.isBuffer(output.body)
                ? output.body
                : output.body instanceof Uint8Array
                  ? Buffer.from(output.body)
                  : output.body,
            )
          }
        } else {
          next(XRPCError.fromError(output))
        }
      } catch (err: unknown) {
        // Once the client has disconnected the socket is closed and no
        // response is deliverable, so we don't forward the rejection. We key on
        // the abort flag rather than the error's type on purpose: cancellation
        // surfaces in different shapes (fetch AbortError, Connect-RPC "canceled"
        // ConnectError, ...) and matching on one would miss the others. The
        // error is still logged so a genuine error racing with a disconnect
        // leaves a trace rather than vanishing.
        if (controller.signal.aborted) {
          log.info(
            { method: req.method, url: req.url, err },
            'request aborted after client disconnect',
          )
          return
        }
        // Express will not call the next middleware (errorMiddleware in this case)
        // if the value passed to next is false-y (e.g. null, undefined, 0).
        // Hence we replace it with an InternalServerError.
        if (!err) {
          next(new InternalServerError())
        } else {
          next(err)
        }
      } finally {
        if (onClose) res.off('close', onClose)
      }
    }
  }

  protected async addSubscription<A extends Auth = Auth>(
    nsid: string,
    def: LexXrpcSubscription,
    cfg: StreamConfig<A, Params>,
  ) {
    this.addSubscriptionInternal(
      nsid,
      this.createLexiconParamsVerifier(nsid, def),
      this.createAuthVerifier(cfg),
      // @NOTE outgoing messages are not validated against the lexicon schema
      // (unlike the handlers for @atproto/lex based subscriptions)
      cfg.handler,
    )
  }

  protected addSubscriptionInternal<A extends Auth, P extends Params>(
    nsid: string,
    paramsVerifier: ParamsVerifierInternal<P>,
    authVerifier: AuthVerifierInternal<StreamAuthContext<P>, A> | null,
    handler: (ctx: StreamContext<A, P>) => AsyncIterable<unknown>,
  ) {
    this.subscriptions.set(
      nsid,
      new XrpcStreamServer({
        noServer: true,
        handler: async function* (req, signal) {
          try {
            // validate request
            const params = paramsVerifier(req)

            // authenticate request
            const auth = authVerifier
              ? await authVerifier({ req, params })
              : (undefined as A)

            // stream
            for await (const item of handler({ req, params, auth, signal })) {
              yield item instanceof Frame
                ? item
                : MessageFrame.fromLexValue(item as LexValue, nsid)
            }
          } catch (err) {
            yield ErrorFrame.fromError(err)
          }
        },
      }),
    )
  }

  private createAuthVerifier<C, A extends AuthResult>(cfg: {
    auth?: AuthVerifier<C, A>
  }): null | AuthVerifierInternal<C, A> {
    const { auth } = cfg
    if (!auth) return null

    return async (ctx) => {
      const result = await auth(ctx)
      return excludeErrorResult(result)
    }
  }

  private createLexiconParamsVerifier<P extends Params = Params>(
    nsid: string,
    def: LexXrpcQuery | LexXrpcProcedure | LexXrpcSubscription,
  ) {
    return createLexiconParamsVerifier<P>(nsid, def, this.lex)
  }

  private createLexiconInputVerifier<I extends Input = Input>(
    nsid: string,
    def: LexXrpcQuery | LexXrpcProcedure,
    opts?: RouteOptions,
  ): InputVerifierInternal<I> {
    return createLexiconInputVerifier(
      nsid,
      def,
      {
        blobLimit: opts?.blobLimit ?? this.options.payload?.blobLimit,
        jsonLimit: opts?.jsonLimit ?? this.options.payload?.jsonLimit,
        textLimit: opts?.textLimit ?? this.options.payload?.textLimit,
      },
      this.lex,
    )
  }

  private createLexiconOutputVerifier<O extends Output = Output>(
    nsid: string,
    def: LexXrpcQuery | LexXrpcProcedure,
  ): null | OutputVerifierInternal<O> {
    if (this.options.validateResponse === false) {
      return null
    }
    return createLexiconOutputVerifier(nsid, def, this.lex)
  }

  private createSchemaParamsVerifier<
    M extends l.Procedure | l.Query | l.Subscription,
  >(
    ns: l.Main<M>,
    opts?: RouteOptions,
  ): ParamsVerifierInternal<LexMethodParams<M>> {
    return createSchemaParamsVerifier<M>(ns, opts)
  }

  private createSchemaInputVerifier<M extends l.Procedure | l.Query>(
    ns: l.Main<M>,
    opts?: RouteOptions,
  ): InputVerifierInternal<LexMethodInput<M>> {
    return createSchemaInputVerifier<M>(ns, {
      blobLimit: opts?.blobLimit ?? this.options.payload?.blobLimit,
      jsonLimit: opts?.jsonLimit ?? this.options.payload?.jsonLimit,
      textLimit: opts?.textLimit ?? this.options.payload?.textLimit,
      inputProcessingOptions:
        opts?.inputProcessingOptions ??
        this.options.payload?.inputProcessingOptions,
    })
  }

  private createSchemaOutputVerifier<M extends l.Procedure | l.Query>(
    ns: l.Main<M>,
  ): null | OutputVerifierInternal<LexMethodOutput<M>> {
    if (this.options.validateResponse === false) {
      return null
    }
    return createSchemaOutputVerifier<M>(ns)
  }

  private enableStreamingOnListen(app: Application) {
    const _listen = app.listen
    app.listen = (...args) => {
      // @ts-ignore the args spread
      const httpServer = _listen.call(app, ...args)
      httpServer.on('upgrade', (req, socket, head) => {
        const nsid = req.url ? extractUrlNsid(req.url) : undefined
        const sub = nsid ? this.subscriptions.get(nsid) : undefined
        if (!sub) return socket.destroy()
        sub.wss.handleUpgrade(req, socket, head, (ws) =>
          sub.wss.emit('connection', ws, req),
        )
      })
      return httpServer
    }
  }

  private createRouteRateLimiter<
    A extends Auth,
    P extends Params,
    I extends Input,
    O extends Output,
  >(
    nsid: string,
    config: MethodConfig<A, P, I, O>,
  ): HttpRateLimiter<HandlerContext<A, P, I>> | undefined {
    // @NOTE global & shared rate limiters are instantiated with a context of
    // HandlerContext which is compatible (more generic) with the context of
    // this route specific rate limiters (C). For this reason, it's safe to cast
    // the context of the global rate limiter to the context of the route
    // specific rate limiter (HandlerContext<A, P, I>).

    const globalRateLimiter = this.globalRateLimiter as
      HttpRateLimiter<HandlerContext<A, P, I>> | undefined

    // No route specific rate limiting configured, use the global rate limiter.
    if (!config.rateLimit) return globalRateLimiter

    const { rateLimits } = this.options

    // @NOTE Silently ignore creation of route specific rate limiter if the
    // `rateLimits` options was not provided to the constructor.
    if (!rateLimits) return globalRateLimiter

    const { creator, bypass, skipDefaultKeyedRouteLimits } = rateLimits

    // @NOTE `i` indexes the unfiltered list so that key prefixes don't shift
    // when `skipDefaultKeyedRouteLimits` drops some of the route's limits.
    const rateLimiters = asArray(config.rateLimit).flatMap((options, i) => {
      if (isSharedRateLimitOpts(options)) {
        const rateLimiter = this.sharedRateLimiters?.get(options.name) as
          RateLimiterI<HandlerContext<A, P, I>> | undefined

        // The route config references a shared rate limiter that does not
        // exist. This is a configuration error.
        assert(rateLimiter, `Shared rate limiter "${options.name}" not defined`)

        return [
          WrappedRateLimiter.from<HandlerContext<A, P, I>>(
            rateLimiter,
            options,
          ),
        ]
      } else if (!options.calcKey && skipDefaultKeyedRouteLimits) {
        return []
      } else {
        return [
          creator({
            ...options,
            calcKey: options.calcKey ?? defaultKey,
            calcPoints: options.calcPoints ?? defaultPoints,
            keyPrefix: `${nsid}-${i}`,
            // As for global and shared limits: when the store fails (Redis
            // down, say), log and let the request through unless the route
            // asks to fail closed.
            onError: options.failClosed
              ? undefined
              : rateLimiterLoggerErrorHandler,
          }),
        ]
      }
    })

    // If the route config contains an empty array, or all of its limits were
    // skipped, use global rate limiter.
    if (!rateLimiters.length) return globalRateLimiter

    // The global rate limiter (if present) should be applied in addition to
    // the route specific rate limiters.
    if (globalRateLimiter) rateLimiters.push(globalRateLimiter)

    return HttpRateLimiter.from<HandlerContext<A, P, I>>(rateLimiters, {
      bypass,
    })
  }
}

/**
 * Rejects the "/xrpc/" paths the catchall route can't match (e.g. "/xrpc/" or
 * "/xrpc/a/b") with the same error the catchall returns for a malformed NSID.
 * Requests the catchall passed on (valid NSID) are left untouched.
 */
const invalidXrpcPathHandler: RequestHandler = (req, res, next) => {
  if (req.url.startsWith('/xrpc/') && !extractUrlNsid(req.url)) {
    next(new InvalidRequestError('invalid xrpc path'))
  } else {
    next()
  }
}

/**
 * Rejects the "/xrpc/" paths whose NSID express can't decode as the catchall
 * route's parameter (e.g. "/xrpc/%E0%A4%A"), which it reports as an error
 * rather than as a route that didn't match.
 */
const invalidXrpcParamHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (
    err instanceof URIError &&
    (err as URIError & { status?: unknown }).status === 400 &&
    req.url.startsWith('/xrpc/')
  ) {
    next(new InvalidRequestError('invalid xrpc path'))
  } else {
    next(err)
  }
}

// pipeline() adds 7 'close' listeners to a ServerResponse. 0 means unlimited.
function pipeToResponse(stream: Readable, res: ServerResponse) {
  const max = res.getMaxListeners()
  if (max > 0) res.setMaxListeners(max + 7)
  return pipeline(stream, res)
}

function createErrorMiddleware({
  errorParser = (err) => XRPCError.fromError(err),
}: Options): ErrorRequestHandler {
  return (err, req, res, next) => {
    const nsid = extractUrlNsid(req.originalUrl)
    const xrpcError = errorParser(err)

    // Use the request's logger (if available) to benefit from request context
    // (id, timing) and logging configuration (serialization, etc.).
    const logger = isPinoHttpRequest(req) ? req.log : log

    const msgError = xrpcError.error || 'Unknown'
    const msgLoc = nsid ? `xrpc method ${nsid}` : `${req.method} ${req.url}`
    const msgDetail = xrpcError.message ? ` (${xrpcError.message})` : ''
    const msg = `${msgError} error in ${msgLoc}${msgDetail}`

    logger.error(
      {
        // @NOTE Computation of error stack is an expensive operation, so
        // we strip it for expected (non-server) errors.
        err:
          xrpcError instanceof InternalServerError ||
          process.env.NODE_ENV === 'development'
            ? err
            : toSimplifiedErrorLike(err),

        // XRPC specific properties, for easier browsing of logs
        nsid,
        type: xrpcError.type,
        status: xrpcError.statusCode,
        payload: xrpcError.payload,

        // Ensure that the logged item's name is set to LOGGER_NAME, instead of
        // the name of the pino-http logger, to ensure consistency across logs.
        name: LOGGER_NAME,
      },
      msg,
    )

    if (res.headersSent) {
      return next(err)
    }

    return res.status(xrpcError.statusCode).json(xrpcError.payload)
  }
}

function isPinoHttpRequest(req: IncomingMessage): req is IncomingMessage & {
  log: { error: (obj: unknown, msg: string) => void }
} {
  return typeof (req as { log?: any }).log?.error === 'function'
}

function toSimplifiedErrorLike(err: unknown): unknown {
  if (err instanceof Error) {
    // Transform into an "ErrorLike" for pino's std "err" serializer
    return {
      ...err,
      // Carry over non-enumerable properties
      message: err.message,
      name:
        !Object.hasOwn(err, 'name') &&
        Object.prototype.toString.call(err.constructor) === '[object Function]'
          ? err.constructor.name // extract the class name for sub-classes of Error
          : err.name,
      // @NOTE Error.stack, Error.cause and AggregateError.error are non
      // enumerable properties so they won't be spread to the ErrorLike
    }
  }

  return err
}

function buildRateLimiterOptions<C extends HandlerContext = HandlerContext>({
  name,
  calcKey = defaultKey,
  calcPoints = defaultPoints,
  failClosed = false,
  durationMs,
  points,
}: ServerRateLimitDescription<C>): RateLimiterOptions<C> {
  return {
    durationMs,
    points,
    calcKey,
    calcPoints,
    keyPrefix: `rl-${name}`,
    onError: failClosed
      ? undefined // Let the error propagate
      : rateLimiterLoggerErrorHandler,
  }
}

const defaultPoints: CalcPointsFn = () => 1

/**
 * @note when using a proxy, ensure headers are getting forwarded correctly:
 * `app.set('trust proxy', true)`
 *
 * @see {@link https://expressjs.com/en/guide/behind-proxies.html}
 */
const defaultKey: CalcKeyFn<HandlerContext> = ({ req }) => req.ip

async function rateLimiterLoggerErrorHandler(
  err: unknown,
  ctx: HandlerContext,
  { limiter: { keyPrefix, points, duration } }: RateLimiterErrorHandlerDetails,
): Promise<null> {
  const { req } = ctx
  const logger = isPinoHttpRequest(req) ? req.log : log

  logger.error(
    { err, keyPrefix, points, duration },
    'rate limiter failed to consume points',
  )

  return null
}
