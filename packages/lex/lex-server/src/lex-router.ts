import { encode } from '@atproto/lex-cbor'
import {
  LexError,
  type LexErrorData,
  type LexValue,
  isPlainObject,
  ui8Concat,
} from '@atproto/lex-data'
import { lexParseJsonBytes, lexToJson } from '@atproto/lex-json'
import { isCausedBySignal } from '@atproto/lex-rpc'
import {
  type DidString,
  type InferMethodMessage,
  type InferMethodOutput,
  type InferMethodOutputBody,
  type InferMethodOutputEncoding,
  type InferMethodParams,
  type InferParsedMethodInput,
  type Main,
  type NsidString,
  type Procedure,
  type Query,
  type Subscription,
  getMain,
  isDidString,
  isNsidString,
} from '@atproto/lex-schema'
import { LexServerError } from './errors.js'
import { drainWebsocket } from './lib/drain-websocket.js'
import { yieldToEventLoop } from './lib/yield-to-event-loop.js'

const XRPC_PATH_PREFIX = '/xrpc/'
const XRPC_HEALTH_CHECK_PATH = '/xrpc/_health'

// Maximum time a subscription may send messages without yielding to the event
// loop
const EVENT_LOOP_BUDGET_MS = 10

type Awaitable<T> = T | Promise<T>

/**
 * Union type representing the supported Lexicon method types.
 *
 * - `Query`: Read-only methods invoked via HTTP GET
 * - `Procedure`: Methods that may modify state, invoked via HTTP POST
 * - `Subscription`: Real-time streaming methods over WebSocket
 */
export type LexMethod = Query | Procedure | Subscription

/**
 * Network address for TCP or UDP connections.
 *
 * @example
 * ```typescript
 * const addr: NetAddr = {
 *   hostname: '127.0.0.1',
 *   port: 3000,
 *   transport: 'tcp'
 * }
 * ```
 */
export type NetAddr = {
  /** The hostname or IP address of the connection. */
  hostname: string
  /** The port number of the connection. */
  port: number
  /** The transport protocol used. */
  transport: 'tcp' | 'udp'
}

/**
 * Unix domain socket address.
 *
 * @example
 * ```typescript
 * const addr: UnixAddr = {
 *   path: '/var/run/app.sock',
 *   transport: 'unix'
 * }
 * ```
 */
export type UnixAddr = {
  /** The filesystem path to the Unix socket. */
  path: string
  /** The transport protocol used. */
  transport: 'unix' | 'unixpacket'
}

/**
 * Union type for all supported address types.
 *
 * Can be a network address ({@link NetAddr}), Unix socket address ({@link UnixAddr}),
 * or `undefined` when the address is not available.
 */
export type Addr = NetAddr | UnixAddr | undefined

/**
 * Metadata about the client connection for an incoming request.
 *
 * @typeParam A - The address type, defaults to {@link Addr}
 *
 * @example
 * ```typescript
 * const info: ConnectionInfo<NetAddr> = {
 *   remoteAddr: { hostname: '192.168.1.1', port: 54321, transport: 'tcp' },
 *   completed: new Promise((resolve) => socket.on('close', resolve))
 * }
 * ```
 */
export type ConnectionInfo<A extends Addr = Addr> = {
  /** The remote address of the client, if available. */
  remoteAddr: A
  /** Promise that resolves when the connection is fully closed. */
  completed: Promise<void>
}

/**
 * Function signature for handling HTTP requests in the XRPC router.
 *
 * This is the standard fetch-style handler that processes incoming requests
 * and returns responses. It is used both internally by the router and can
 * be used to integrate with other HTTP frameworks.
 *
 * @param request - The incoming HTTP request
 * @param connection - Optional connection metadata including remote address
 * @returns A promise resolving to the HTTP response
 *
 * @example
 * ```typescript
 * const handler: FetchHandler = async (request, connection) => {
 *   console.log('Request from:', connection?.remoteAddr)
 *   return new Response('Hello, World!')
 * }
 * ```
 */
export type FetchHandler = (
  request: Request,
  connection?: ConnectionInfo,
) => Promise<Response>

/**
 * Context object passed to XRPC method handlers.
 *
 * Contains all the information needed to process a request, including
 * parsed parameters, authentication credentials, and the raw request object.
 *
 * @typeParam Method - The Lexicon method type (Query, Procedure, or Subscription)
 * @typeParam Credentials - The type of authentication credentials, determined by the auth handler
 *
 * @example
 * ```typescript
 * const handler: LexRouterMethodHandler<MyMethod, UserCredentials> = async (ctx) => {
 *   const { credentials, params, input, signal } = ctx
 *   // credentials.userId is available if auth handler returns UserCredentials
 *   // params contains validated query parameters
 *   // input contains the request body (for procedures)
 *   // signal can be used to abort long-running operations
 *   return { body: { result: 'success' } }
 * }
 * ```
 */
export type LexRouterHandlerContext<Method extends LexMethod, Credentials> = {
  /** Authentication credentials returned by the auth handler. */
  credentials: Credentials
  /** Parsed and validated request input (body for procedures, undefined for queries). */
  input: InferParsedMethodInput<Method, Body>
  /** Parsed and validated URL query parameters. */
  params: InferMethodParams<Method>
  /** The original HTTP request object. */
  request: Request
  /** Abort signal that is triggered when the request is cancelled. */
  signal: AbortSignal
  /** Connection metadata including remote address. */
  connection?: ConnectionInfo
}

type AsOptionalPayloadOptions<T> = T extends undefined | void
  ? { encoding?: undefined; body?: undefined }
  : T

/**
 * Return type for XRPC method handlers (queries and procedures).
 *
 * Handlers can return either:
 * - A raw {@link Response} object for full control over the HTTP response
 * - An object with `body`, optional `encoding`, and optional `headers`
 *
 * For JSON methods, the body is automatically serialized. For other encodings,
 * the body must be a valid {@link BodyInit} type.
 *
 * @typeParam Method - The Lexicon method type (Query or Procedure)
 *
 * @example
 * ```typescript
 * // Return JSON body (most common)
 * return { body: { users: [...] } }
 *
 * // Return with custom headers
 * return {
 *   body: { data: 'value' },
 *   headers: { 'Cache-Control': 'max-age=3600' }
 * }
 *
 * // Return raw Response for full control
 * return new Response(binaryData, {
 *   headers: { 'Content-Type': 'application/octet-stream' }
 * })
 * ```
 */
export type LexRouterHandlerOutput<Method extends Query | Procedure> =
  | Response
  | ({
      headers?: HeadersInit
    } & (InferMethodOutputEncoding<Method> extends 'application/json'
      ? {
          // Allow omitting body when output is JSON
          encoding?: 'application/json'
          body: InferMethodOutputBody<Method>
        }
      : AsOptionalPayloadOptions<InferMethodOutput<Method, BodyInit>>))

/**
 * Handler function for XRPC query and procedure methods.
 *
 * Receives a context object with request details and credentials,
 * and returns either a Response or a structured output object.
 *
 * @typeParam Method - The Lexicon method type (Query or Procedure)
 * @typeParam Credentials - The type of authentication credentials
 *
 * @example
 * ```typescript
 * const getProfile: LexRouterMethodHandler<GetProfileMethod, UserCredentials> = async (ctx) => {
 *   const profile = await db.getProfile(ctx.params.actor)
 *   return { body: profile }
 * }
 * ```
 */
export type LexRouterMethodHandler<
  Method extends Query | Procedure = Query | Procedure,
  Credentials = unknown,
> = (
  ctx: LexRouterHandlerContext<Method, Credentials>,
) => Awaitable<LexRouterHandlerOutput<Method>>

/**
 * Configuration object for registering an XRPC method with authentication.
 *
 * Used when you need to specify both a handler and an auth function.
 *
 * @typeParam Method - The Lexicon method type (Query or Procedure)
 * @typeParam Credentials - The type of authentication credentials
 *
 * @example
 * ```typescript
 * const config: LexRouterMethodConfig<GetProfileMethod, UserCredentials> = {
 *   handler: async (ctx) => {
 *     return { body: await getProfile(ctx.params.actor) }
 *   },
 *   auth: async ({ request }) => {
 *     return verifyToken(request.headers.get('authorization'))
 *   }
 * }
 * ```
 */
export type LexRouterMethodConfig<
  Method extends Query | Procedure = Query | Procedure,
  Credentials = unknown,
> = {
  /** The handler function that processes the request. */
  handler: LexRouterMethodHandler<Method, Credentials>
  /** Authentication function that validates credentials before the handler runs. */
  auth: LexRouterAuth<Credentials, Method>
}

/**
 * Handler function for XRPC subscription methods (WebSocket streams).
 *
 * Returns an async iterable that yields messages to be sent over the WebSocket.
 * The connection remains open until the iterable completes or an error occurs.
 *
 * @typeParam Method - The Lexicon subscription method type
 * @typeParam Credentials - The type of authentication credentials
 *
 * @example
 * ```typescript
 * const subscribeRepos: LexRouterSubscriptionHandler<SubscribeReposMethod> = async function* (ctx) {
 *   const cursor = ctx.params.cursor ?? 0
 *   for await (const event of eventStream.since(cursor)) {
 *     if (ctx.signal.aborted) break
 *     yield { $type: 'com.atproto.sync.subscribeRepos#commit', ...event }
 *   }
 * }
 * ```
 */
export type LexRouterSubscriptionHandler<
  Method extends Subscription = Subscription,
  Credentials = unknown,
> = (
  ctx: LexRouterHandlerContext<Method, Credentials>,
) => AsyncIterable<InferMethodMessage<Method>>

/**
 * Configuration object for registering an XRPC subscription with authentication.
 *
 * Used when you need to specify both a handler and an auth function for subscriptions.
 *
 * @typeParam Method - The Lexicon subscription method type
 * @typeParam Credentials - The type of authentication credentials
 *
 * @example
 * ```typescript
 * const config: LexRouterSubscriptionConfig<SubscribeReposMethod, ServiceCredentials> = {
 *   handler: async function* (ctx) {
 *     for await (const event of eventStream) {
 *       yield event
 *     }
 *   },
 *   auth: async ({ request }) => {
 *     return verifyServiceAuth(request)
 *   }
 * }
 * ```
 */
export type LexRouterSubscriptionConfig<
  Method extends Subscription = Subscription,
  Credentials = unknown,
> = {
  /** The handler function that yields subscription messages. */
  handler: LexRouterSubscriptionHandler<Method, Credentials>
  /** Authentication function that validates credentials before the handler runs. */
  auth: LexRouterAuth<Credentials, Method>
}

/**
 * Context object passed to authentication handlers.
 *
 * Contains the information needed to authenticate a request before
 * the main handler is invoked.
 *
 * @typeParam Method - The Lexicon method type
 *
 * @example
 * ```typescript
 * const authHandler: LexRouterAuth<UserCredentials> = async (ctx) => {
 *   const token = ctx.request.headers.get('authorization')
 *   if (!token) throw new LexServerAuthError('AuthenticationRequired', 'Missing token')
 *   return { userId: await verifyToken(token) }
 * }
 * ```
 */
export type LexRouterAuthContext<Method extends LexMethod = LexMethod> = {
  /** The Lexicon method definition being called. */
  method: Method
  /** Parsed and validated URL query parameters. */
  params: InferMethodParams<Method>
  /** The original HTTP request object. */
  request: Request
  /** Connection metadata including remote address. */
  connection?: ConnectionInfo
}

/**
 * Authentication handler function for XRPC methods.
 *
 * Called before the main handler to validate authentication credentials.
 * Should return the validated credentials or throw an error if authentication fails.
 *
 * @typeParam Credentials - The type of credentials to return on success
 * @typeParam Method - The Lexicon method type
 *
 * @example
 * ```typescript
 * // Simple token-based auth
 * const tokenAuth: LexRouterAuth<{ userId: string }> = async ({ request }) => {
 *   const token = request.headers.get('authorization')?.replace('Bearer ', '')
 *   if (!token) throw new LexServerAuthError('AuthenticationRequired', 'Token required')
 *   const userId = await verifyToken(token)
 *   if (!userId) throw new LexServerAuthError('AuthenticationRequired', 'Invalid token')
 *   return { userId }
 * }
 *
 * // Using with serviceAuth for AT Protocol service authentication
 * import { serviceAuth } from '@atproto/lex-server'
 * const auth = serviceAuth({
 *   audience: 'did:web:example.com',
 *   safeFetch, // e.g. createSafeFetch() from @atproto-labs/fetch-node
 *   unique: checkNonce,
 * })
 * ```
 */
export type LexRouterAuth<
  Credentials = unknown,
  Method extends LexMethod = LexMethod,
> = (ctx: LexRouterAuthContext<Method>) => Credentials | Promise<Credentials>

/**
 * Context object passed to error handler callbacks.
 *
 * Used for logging and monitoring errors that occur during request handling.
 */
export type HandlerErrorContext = {
  request: Request
  method: LexMethod
  error: LexServerError
}

export type HandlerErrorHook = (
  ctx: HandlerErrorContext,
) => void | Promise<void>

export type SocketErrorContext = {
  request: Request
  method: Subscription
  error: unknown
}

export type SocketErrorHook = (ctx: SocketErrorContext) => void | Promise<void>

/**
 * Function that upgrades an HTTP request to a WebSocket connection.
 *
 * This is platform-specific: Deno provides this natively, while Node.js
 * requires the `upgradeWebSocket` function from this package.
 *
 * @param request - The HTTP request to upgrade
 * @returns An object containing the WebSocket and the upgrade response
 *
 * @example
 * ```typescript
 * // In Node.js, use the provided upgradeWebSocket function
 * import { upgradeWebSocket } from '@atproto/lex-server/nodejs'
 *
 * const router = new LexRouter({ upgradeWebSocket })
 * ```
 */
export type UpgradeWebSocket = (request: Request) => {
  /** The WebSocket instance for bidirectional communication. */
  socket: WebSocket
  /** The HTTP response to return (101 Switching Protocols). */
  response: Response
}

export type HealthCheckData = {
  [x: string]: unknown
  status: 'ok'
}

export type HealthCheckHandler = (
  request: Request,
  connection?: ConnectionInfo,
) => Awaitable<HealthCheckData>

export type HealthCheckErrorContext = {
  request: Request
  connection?: ConnectionInfo
  error: LexServerError
}

export type HealthCheckErrorHook = (
  ctx: HealthCheckErrorContext,
) => void | Promise<void>

/**
 * Configuration options for the {@link LexRouter}.
 *
 * @example
 * ```typescript
 * const options: LexRouterOptions = {
 *   upgradeWebSocket,
 *   onHandlerError: async ({ error, request, method }) => {
 *     console.error(`Error in ${method.nsid}:`, error)
 *     await reportToSentry(error)
 *   },
 *   highWaterMark: 64 * 1024,  // 64KB
 *   lowWaterMark: 16 * 1024    // 16KB
 * }
 * ```
 */
export type LexRouterOptions = {
  /**
   * Function to upgrade HTTP requests to WebSocket connections. Required for
   * subscription methods. Defaults to Deno's built-in
   * {@link globalThis.upgradeWebSocket} if available. For NodeJS, use the
   * homonymous export from `@atproto/lex-server/nodejs`.
   */
  upgradeWebSocket?: UpgradeWebSocket
  /**
   * Callback invoked when an error occurs during request handling. Useful for
   * logging and error reporting. Only called for server errors (5xx); not
   * called for client errors (4xx, e.g. invalid input or a `LexServerError`
   * with a 4xx status thrown by the handler) or request aborts.
   */
  onHandlerError?: HandlerErrorHook
  /**
   * Optional hook for handling errors during generation of WebSocket messages.
   */
  onSocketError?: SocketErrorHook
  /**
   * Optional health check handler. If provided, this function will be called
   * for requests to the /xrpc/_health endpoint, allowing for custom health
   * check logic and responses.
   *
   * If not provided, the server will respond to /xrpc/_health requests with a
   * default JSON response of `{ status: 'ok' }`.
   */
  healthCheck?: HealthCheckHandler
  /**
   * Callback invoked when the {@link LexRouterOptions.healthCheck} handler
   * throws. Only called for server errors (5xx); not called for a
   * `LexServerError` with a 4xx status or for request aborts.
   */
  onHealthCheckError?: HealthCheckErrorHook
  /**
   * Optional fallback handler for requests that are not /xrpc/ paths. Can be
   * used to serve static files or other routes. If not provided, non-/xrpc/
   * requests will return 404 responses.
   */
  fallback?: FetchHandler
  /**
   * High water mark for WebSocket backpressure (in bytes). When buffered data
   * exceeds this, the handler will wait before sending more.
   */
  highWaterMark?: number
  /**
   * Low water mark for WebSocket backpressure (in bytes). The handler resumes
   * sending when buffered data drops below this.
   */
  lowWaterMark?: number
}

/**
 * XRPC router for handling AT Protocol Lexicon methods.
 *
 * The router handles HTTP routing, parameter parsing, input validation,
 * authentication, and response serialization for XRPC methods. It supports
 * queries (GET), procedures (POST), and subscriptions (WebSocket).
 *
 * @example Setting up a basic XRPC server
 * ```typescript
 * import { LexRouter } from '@atproto/lex-server'
 * import { serve, upgradeWebSocket } from '@atproto/lex-server/nodejs'
 * import { getProfile, createPost, subscribeRepos } from './lexicons.js'
 *
 * const router = new LexRouter({ upgradeWebSocket })
 *
 * // Register a query handler (GET request)
 * router.add(getProfile, async (ctx) => {
 *   const profile = await db.getProfile(ctx.params.actor)
 *   return { body: profile }
 * })
 *
 * // Register a procedure handler with authentication (POST request)
 * router.add(createPost, {
 *   handler: async (ctx) => {
 *     const post = await db.createPost(ctx.credentials.did, ctx.input.body)
 *     return { body: { uri: post.uri, cid: post.cid } }
 *   },
 *   auth: async ({ request }) => {
 *     return verifyAccessToken(request)
 *   }
 * })
 *
 * // Register a subscription handler (WebSocket)
 * router.add(subscribeRepos, async function* (ctx) {
 *   for await (const event of eventStream.since(ctx.params.cursor)) {
 *     if (ctx.signal.aborted) break
 *     yield event
 *   }
 * })
 *
 * // Start the server
 * const server = await serve(router, { port: 3000 })
 * console.log('XRPC server listening on port 3000')
 * ```
 *
 * @example Using with service authentication
 * ```typescript
 * import { LexRouter, serviceAuth } from '@atproto/lex-server'
 *
 * const router = new LexRouter()
 *
 * const auth = serviceAuth({
 *   audience: 'did:web:api.example.com',
 *   safeFetch, // e.g. createSafeFetch() from @atproto-labs/fetch-node
 *   unique: async (nonce) => {
 *     // Check and record nonce uniqueness
 *     return await nonceStore.checkAndAdd(nonce)
 *   }
 * })
 *
 * router.add(protectedMethod, {
 *   handler: async (ctx) => {
 *     // ctx.credentials contains { did, didDocument, jwt }
 *     return { body: { callerDid: ctx.credentials.did } }
 *   },
 *   auth
 * })
 * ```
 */
export class LexRouter {
  /** Map of NSID strings to their fetch handlers. */
  readonly handlers: Map<NsidString, FetchHandler> = new Map()

  options: LexRouterOptions

  /**
   * Creates a new XRPC router.
   *
   * @param options - Router configuration options
   */
  constructor(options: LexRouterOptions = {}) {
    this.options = options
  }

  /**
   * Registers a subscription handler without authentication.
   *
   * @param ns - The Lexicon namespace definition for the subscription
   * @param handler - Async generator function that yields subscription messages
   * @returns This router instance for chaining
   */
  add<M extends Subscription>(
    ns: Main<M>,
    handler: LexRouterSubscriptionHandler<M, void>,
  ): this
  /**
   * Registers a subscription handler with authentication.
   *
   * @param ns - The Lexicon namespace definition for the subscription
   * @param config - Configuration object with handler and auth function
   * @returns This router instance for chaining
   */
  add<M extends Subscription, Credentials>(
    ns: Main<M>,
    config: LexRouterSubscriptionConfig<M, Credentials>,
  ): this
  /**
   * Registers a query or procedure handler without authentication.
   *
   * @param ns - The Lexicon namespace definition for the method
   * @param handler - Handler function that processes requests
   * @returns This router instance for chaining
   */
  add<M extends Query | Procedure>(
    ns: Main<M>,
    handler: LexRouterMethodHandler<M, void>,
  ): this
  /**
   * Registers a query or procedure handler with authentication.
   *
   * @param ns - The Lexicon namespace definition for the method
   * @param config - Configuration object with handler and auth function
   * @returns This router instance for chaining
   */
  add<M extends Query | Procedure, Credentials>(
    ns: Main<M>,
    config: LexRouterMethodConfig<M, Credentials>,
  ): this
  /**
   * Registers a Lexicon method handler.
   *
   * This is the unified overload that accepts any method type with optional authentication.
   *
   * @param ns - The Lexicon namespace definition
   * @param config - Handler function or configuration object
   * @returns This router instance for chaining
   *
   * @throws {TypeError} If a method with the same NSID is already registered
   *
   * @example
   * ```typescript
   * // Register without auth (credentials will be void)
   * router.add(myQuery, async (ctx) => {
   *   return { body: { data: 'value' } }
   * })
   *
   * // Register with auth
   * router.add(myProcedure, {
   *   handler: async (ctx) => {
   *     console.log('Caller:', ctx.credentials.userId)
   *     return { body: { success: true } }
   *   },
   *   auth: async ({ request }) => ({ userId: await verifyToken(request) })
   * })
   * ```
   */
  add<M extends LexMethod, Credentials = unknown>(
    ns: Main<M>,
    config: M extends Subscription
      ? | LexRouterSubscriptionHandler<M, Credentials>
        | LexRouterSubscriptionConfig<M, Credentials>
      : M extends Query | Procedure
        ? | LexRouterMethodHandler<M, Credentials>
          | LexRouterMethodConfig<M, Credentials>
        : never,
  ): this
  add<M extends LexMethod>(
    ns: Main<M>,
    config:
      | LexRouterSubscriptionHandler<any, any>
      | LexRouterSubscriptionConfig<any, any>
      | LexRouterMethodHandler<any, any>
      | LexRouterMethodConfig<any, any>,
  ) {
    const method = getMain(ns)
    const nsid = normalizeNsid(method.nsid)

    if (this.handlers.has(nsid)) {
      throw new TypeError(`Method ${method.nsid} already registered`)
    }

    const methodConfig =
      typeof config === 'function'
        ? { handler: config, auth: undefined }
        : config

    const handler: FetchHandler =
      method.type === 'subscription'
        ? this.buildSubscriptionHandler(
            method,
            methodConfig.handler as LexRouterSubscriptionHandler<any, any>,
            methodConfig.auth,
          )
        : this.buildMethodHandler(
            method,
            methodConfig.handler as LexRouterMethodHandler<any, any>,
            methodConfig.auth,
          )

    this.handlers.set(nsid, handler)

    return this
  }

  private buildMethodHandler<Method extends Query | Procedure, Credentials>(
    method: Method,
    methodHandler: LexRouterMethodHandler<Method, Credentials>,
    auth?: LexRouterAuth<Credentials, Method>,
  ): FetchHandler {
    const getInput = (
      method.type === 'procedure'
        ? getProcedureInput.bind(method)
        : getQueryInput.bind(method)
    ) as (request: Request) => Promise<InferParsedMethodInput<Method, Body>>

    return async (request, connection) => {
      // @NOTE CORS requests should be handled by a middleware before reaching
      // this point.
      if (
        (method.type === 'procedure' && request.method !== 'POST') ||
        (method.type === 'query' &&
          request.method !== 'GET' &&
          request.method !== 'HEAD')
      ) {
        return invalidRequestResponse('Method not allowed', 405)
      }

      try {
        const url = new URL(request.url)
        const params = method.parameters.fromURLSearchParams(
          url.searchParams,
        ) as InferMethodParams<Method>

        const credentials = auth
          ? await auth({ method, params, request, connection })
          : (undefined as Credentials)

        const input = await getInput(request)

        const output = await methodHandler({
          credentials,
          params,
          input,
          request,
          connection,
          signal: request.signal,
        })

        if (output instanceof Response) {
          return output
        }

        // @TODO add validation of output based on method.output.schema?

        if (output.body === undefined && output.encoding === undefined) {
          return new Response(null, { status: 200, headers: output.headers })
        }

        if (method.output?.encoding === 'application/json') {
          return Response.json(lexToJson(output.body as LexValue), {
            status: 200,
            headers: output.headers,
          })
        }

        const headers = new Headers(output.headers)
        headers.set('content-type', output.encoding!)
        return new Response(output.body as BodyInit | null | undefined, {
          status: 200,
          headers,
        })
      } catch (error) {
        return this.handlerError(request, method, error)
      }
    }
  }

  private buildSubscriptionHandler<Method extends Subscription, Credentials>(
    method: Method,
    methodHandler: LexRouterSubscriptionHandler<Method, Credentials>,
    auth?: LexRouterAuth<Credentials, Method>,
  ): FetchHandler {
    const {
      onSocketError,
      upgradeWebSocket = (globalThis as any).Deno?.upgradeWebSocket as
        UpgradeWebSocket | undefined,
    } = this.options
    if (!upgradeWebSocket) {
      throw new TypeError(
        'WebSocket upgrade not supported in this environment. Please provide an upgradeWebSocket option when creating the LexRouter.',
      )
    }

    return async (request, connection) => {
      if (request.method !== 'GET') {
        return invalidRequestResponse('Method not allowed', 405)
      }

      if (
        request.headers.get('connection')?.toLowerCase() !== 'upgrade' ||
        request.headers.get('upgrade')?.toLowerCase() !== 'websocket'
      ) {
        return invalidRequestResponse(
          'XRPC subscriptions are only available over WebSocket',
          426,
          {
            Connection: 'Upgrade',
            Upgrade: 'websocket',
          },
        )
      }

      if (request.signal.aborted) {
        return invalidRequestResponse('Request aborted', 499)
      }

      try {
        const { response, socket } = upgradeWebSocket(request)

        // @NOTE We are using a distinct signal than request.signal because that
        // signal may get aborted before the WebSocket is closed (this is the
        // case with Deno).
        const abortController = new AbortController()
        const { signal } = abortController
        const abort = () => abortController.abort()

        const onOpen = async () => {
          try {
            const url = new URL(request.url)
            const params = method.parameters.fromURLSearchParams(
              url.searchParams,
            ) as InferMethodParams<Method>

            const credentials: Credentials = auth
              ? await auth({ method, params, request, connection })
              : (undefined as Credentials)

            signal.throwIfAborted()

            const iterable = methodHandler({
              credentials,
              params,
              input: undefined as InferParsedMethodInput<Method, Body>,
              request,
              connection,
              signal,
            })

            const iterator = iterable[Symbol.asyncIterator]()

            if (iterator.return) {
              signal.addEventListener(
                'abort',
                () => {
                  // @NOTE if iterator.return() throws, and no onSocketError is
                  // provided, or if onSocketError itself throws, the error will
                  // be unhandled, causing the process to crash. This is
                  // intentional, as it surfaces critical errors that occur
                  // during cleanup of the subscription.

                  void new Promise((resolve) => {
                    // Wrapping in new Promise to catch any potential sync errors thrown by iterator.return()
                    resolve(iterator.return!())
                  }).catch(
                    onSocketError
                      ? (error) => onSocketError({ request, method, error })
                      : null,
                  )
                },
                {
                  once: true,
                },
              )
            }

            let yieldedAt = performance.now()

            while (!signal.aborted && socket.readyState === 1) {
              const result = await iterator.next()
              if (result.done) break

              // @TODO add validation of output based on method.output.schema?

              const data = encodeMessageFrame(method, result.value)

              socket.send(data)

              // Apply backpressure by waiting for the buffered data to drain
              // before generating the next message
              await drainWebsocket(socket, signal, this.options)

              // A handler that yields without awaiting (e.g. replaying a
              // backlog) would otherwise keep this loop in the microtask
              // queue for as long as the socket accepts writes, starving I/O
              // and timers, including the server's own termination.
              if (performance.now() - yieldedAt > EVENT_LOOP_BUDGET_MS) {
                await yieldToEventLoop()
                yieldedAt = performance.now()
              }
            }

            if (socket.readyState === 1) {
              socket.close(1000)
            }
          } catch (error) {
            // If the socket is still open, send an error frame before closing
            if (socket.readyState === 1) {
              const isLexError = error instanceof LexError

              // https://www.rfc-editor.org/rfc/rfc6455#section-7.4.1
              const code =
                isLexError && method.errors?.includes(error.error)
                  ? 1008 // Policy Violation for known LexErrors
                  : 1011 // Internal Error for unexpected errors

              if (isLexError) {
                socket.send(encodeErrorFrame(error.toJSON()))
                socket.close(code, error.error)
              } else {
                const error = 'InternalServerError'
                const message = 'An internal error occurred'
                socket.send(encodeErrorFrame({ error, message }))
                socket.close(code, error)
              }
            }

            if (onSocketError && !isCausedBySignal(error, signal)) {
              await onSocketError({ request, method, error })
            }
          } finally {
            abortController.abort()
          }
        }

        socket.addEventListener('error', abort)
        socket.addEventListener('close', abort)
        socket.addEventListener('open', onOpen)
        socket.addEventListener('message', onMessage)

        return response
      } catch (error) {
        return this.handlerError(request, method, error)
      }
    }
  }

  private async handlerError(
    request: Request,
    method: LexMethod,
    cause: unknown,
  ) {
    // Only report unexpected processing errors
    if (isCausedBySignal(cause, request.signal)) {
      return Response.json({ error: 'RequestAborted' }, { status: 499 })
    }

    const error = LexServerError.from(cause)

    // Client errors (4xx) are part of the method's normal operation
    const { onHandlerError } = this.options
    if (onHandlerError && error.status >= 500) {
      await onHandlerError({ error, request, method })
    }

    return error.toResponse()
  }

  /**
   * The main fetch handler for processing XRPC requests.
   *
   * Routes incoming requests to the appropriate method handler based on the
   * NSID in the URL path. Returns appropriate error responses for invalid
   * paths or unimplemented methods.
   *
   * This handler can be used directly with HTTP servers that support the
   * fetch API pattern, or converted to a Node.js request listener using
   * `toRequestListener()`.
   *
   * @param request - The incoming HTTP request
   * @param connection - Optional connection metadata
   * @returns A promise resolving to the HTTP response
   *
   * @example
   * ```typescript
   * // Use with Deno
   * Deno.serve(router.fetch)
   *
   * // Use with Bun
   * Bun.serve({ fetch: router.fetch })
   *
   * // Use with Node.js
   * import { toRequestListener } from '@atproto/lex-server/nodejs'
   * const listener = toRequestListener(router.fetch)
   * http.createServer(listener).listen(3000)
   * ```
   */
  fetch: FetchHandler = async (
    request: Request,
    connection?: ConnectionInfo,
  ): Promise<Response> => {
    const { pathname } = new URL(request.url)

    if (!pathname.startsWith(XRPC_PATH_PREFIX)) {
      // Handle non XRPC paths
      const { fallback } = this.options
      if (fallback) return fallback(request, connection)
      return new Response('Not Found', { status: 404 })
    }

    const atprotoProxy = request.headers.get('atproto-proxy')

    if (pathname === XRPC_HEALTH_CHECK_PATH) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return invalidRequestResponse('Method not allowed', 405)
      }
      if (atprotoProxy != null) {
        return invalidRequestResponse(
          'atproto-proxy header is not allowed on health check endpoint',
        )
      }

      const { healthCheck, onHealthCheckError } = this.options

      try {
        const data: HealthCheckData = healthCheck
          ? await healthCheck(request, connection)
          : { status: 'ok' }

        return Response.json(data, {
          headers: { 'cache-control': 'max-age=5' },
        })
      } catch (cause) {
        if (isCausedBySignal(cause, request.signal)) {
          return Response.json({ error: 'RequestAborted' }, { status: 499 })
        }

        const error = LexServerError.from(cause)

        if (onHealthCheckError && error.status >= 500) {
          await onHealthCheckError({ error, request, connection })
        }

        return error.toResponse()
      }
    }

    const subPath = pathname.slice(XRPC_PATH_PREFIX.length)

    if (!isNsidString(subPath)) {
      return invalidRequestResponse('Invalid NSID in URL path')
    }

    const nsid = normalizeNsid(subPath)
    if (atprotoProxy == null) {
      const handler = this.handlers.get(nsid)
      if (handler) return handler(request, connection)
    } else {
      // Handle service proxying logic.

      const proxyInfo = parseAtprotoProxyHeader(atprotoProxy)
      if (!proxyInfo) {
        return invalidRequestResponse(
          `Invalid atproto-proxy header value: ${atprotoProxy}`,
        )
      }

      // @TODO actually implement service proxying logic here. The reason it was
      // not done already is because we want to perform all the heavy lifting
      // here, while still allowing the possibility to override the endpoint
      // resolution, etc.

      // @NOTE see ./service-auth.ts for potential common code (did resolver, etc.)
    }

    return Response.json(
      {
        error: 'MethodNotImplemented',
        message: `XRPC method "${nsid}" not implemented on this server`,
      },
      { status: 501 },
    )
  }
}

async function getProcedureInput<M extends Procedure>(
  this: M,
  request: Request,
): Promise<InferParsedMethodInput<M, Body>> {
  const encodingRaw = request.headers
    .get('content-type')
    ?.split(';')[0]
    .trim()
    .toLowerCase()

  const encoding =
    encodingRaw ||
    // If the caller did not provide a content-type, but the method
    // expects an input, assume binary
    (request.body != null && this.input.encoding != null
      ? 'application/octet-stream'
      : undefined)

  if (!this.input.matchesEncoding(encoding)) {
    throw new LexServerError(400, {
      error: 'InvalidRequest',
      message: `Invalid content-type: ${encoding}`,
    })
  }

  if (this.input.encoding === 'application/json') {
    // @TODO limit size?
    // @NOTE Body#bytes() is only available from Node 22.3 (undici 6.17)
    const bytes = new Uint8Array(await request.arrayBuffer())
    let data: LexValue
    try {
      data = lexParseJsonBytes(bytes)
    } catch (cause) {
      throw new LexServerError(
        400,
        {
          error: 'InvalidRequest',
          message: cause instanceof Error ? cause.message : String(cause),
        },
        undefined,
        { cause },
      )
    }
    const body = this.input.schema ? this.input.schema.parse(data) : data
    return { encoding, body } as InferParsedMethodInput<M, Body>
  } else if (this.input.encoding) {
    const body: Body = request
    return { encoding, body } as InferParsedMethodInput<M, Body>
  } else {
    return undefined as InferParsedMethodInput<M, Body>
  }
}

async function getQueryInput<M extends Query>(
  this: M,
  request: Request,
): Promise<InferParsedMethodInput<M, Body>> {
  if (
    request.body ||
    request.headers.has('content-type') ||
    request.headers.has('content-length')
  ) {
    throw new LexServerError(400, {
      error: 'InvalidRequest',
      message: 'GET requests must not have a body',
    })
  }

  return undefined as InferParsedMethodInput<M, Body>
}

function onMessage(this: WebSocket, _event: unknown) {
  const error = 'InvalidRequest'
  const message = 'XRPC subscriptions do not accept messages'
  this.send(encodeErrorFrame({ error, message }))
  // 1003 indicates that an endpoint is terminating the connection
  // because it has received a type of data it cannot accept (e.g., an
  // endpoint that understands only text data MAY send this if it
  // receives a binary message).
  this.close(1003, error)
}

// Pre-encoded frame header for error frames
const ERROR_FRAME_HEADER = /*#__PURE__*/ encode({ op: -1 })

function encodeErrorFrame(errorData: LexErrorData): Uint8Array<ArrayBuffer> {
  return ui8Concat([ERROR_FRAME_HEADER, encode(errorData)])
}

// Pre-encoded frame header for message frames with unknown type
const UNKNOWN_MESSAGE_FRAME_HEADER = /*#__PURE__*/ encode({ op: 1 })

function encodeMessageFrame(
  method: Subscription,
  value: LexValue,
): Uint8Array<ArrayBuffer> {
  if (isPlainObject(value) && typeof value.$type === 'string') {
    const { $type, ...rest } = value
    return ui8Concat([
      encode({
        op: 1,
        t:
          // If $type starts with `nsid#`, strip the NSID prefix
          $type.charCodeAt(0) !== 0x23 && // '#'
          $type.charCodeAt(method.nsid.length) === 0x23 && // '#'
          $type.startsWith(method.nsid)
            ? $type.slice(method.nsid.length)
            : $type,
      }),
      encode(rest),
    ])
  }

  return ui8Concat([UNKNOWN_MESSAGE_FRAME_HEADER, encode(value)])
}

export type ServiceProxyInfo = {
  did: DidString
  serviceId: string
}

function parseAtprotoProxyHeader(value: string): ServiceProxyInfo | null {
  // /!\ Hot path

  // (fast) sanity check to avoid unnecessary parsing for non-DID values
  if (!value.startsWith('did:')) return null

  // The format is expected to be `did:example:service#serviceId`
  const hashIndex = value.indexOf('#')
  if (hashIndex === -1) return null

  const fragmentIndex = hashIndex + 1
  // Basic validation if the fragment
  if (fragmentIndex === value.length) return null
  if (value.includes('#', fragmentIndex)) return null
  if (value.includes(' ', fragmentIndex)) return null

  const did = value.slice(0, hashIndex)
  if (!isDidString(did)) return null

  const serviceId = value.slice(fragmentIndex)
  return { did, serviceId }
}

function normalizeNsid(nsid: NsidString): NsidString {
  const lastDotIdx = nsid.lastIndexOf('.')

  // The domain name part of the NSID is case-insensitive, but the last part is
  // case-sensitive. Normalize the domain part to lowercase.
  if (lastDotIdx !== -1 && hasUpperCase(nsid, 0, lastDotIdx)) {
    return `${nsid.slice(0, lastDotIdx).toLowerCase()}.${nsid.slice(lastDotIdx + 1)}` as NsidString
  }

  return nsid
}

function hasUpperCase(str: string, start = 0, end = str.length): boolean {
  for (let i = start; i < end; i++) {
    const code = str.charCodeAt(i)
    if (code >= 0x41 && code <= 0x5a) {
      return true
    }
  }
  return false
}

export function invalidRequestResponse(
  message: string,
  status = 400,
  headers?: HeadersInit,
): Response {
  return Response.json(
    {
      error: 'InvalidRequest',
      message,
    },
    { status, headers },
  )
}
