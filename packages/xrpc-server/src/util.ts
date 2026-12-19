import assert from 'node:assert'
import type {
  IncomingMessage,
  OutgoingMessage,
  ServerResponse,
} from 'node:http'
import { type Duplex, type Readable, pipeline } from 'node:stream'
import bodyParser from 'body-parser'
import type {
  NextFunction,
  Request as ExpressRequest,
  Response as ExpressResponse,
} from 'express'
import { contentType } from 'mime-types'
import { createDecoders } from '@atproto/common'
import { jsonToLex } from '@atproto/lex-json'
import { l } from '@atproto/lex-schema'
import {
  type LexXrpcBody,
  type LexXrpcProcedure,
  type LexXrpcQuery,
  type LexXrpcSubscription,
  type Lexicons,
  jsonToLex as jsonToLexWithBlobRef,
} from '@atproto/lexicon'
import { ResponseType } from '@atproto/xrpc'
import {
  type ErrorResult,
  InternalServerError,
  InvalidRequestError,
  XRPCError,
} from './errors.js'
import { getLogger } from './logger.js'
import {
  type Auth,
  type Input,
  type LexMethodInput,
  type LexMethodOutput,
  type LexMethodParams,
  type Output,
  type Params,
  type RouteOptions,
  type UndecodedParams,
  handlerSuccess,
} from './types.js'

export type Overwrite<T, U> = Omit<T, keyof U> & U

export type ParamsVerifierInternal<P extends Params = Params> = (
  req: IncomingMessage | ExpressRequest,
) => P

export type AuthVerifierInternal<C, A extends Auth = Auth> = (
  ctx: C,
) => Promise<Exclude<A, ErrorResult>>

export type InputVerifierInternal<I extends Input = Input> = (
  req: ExpressRequest,
  res: ExpressResponse,
) => Promise<I>

export type OutputVerifierInternal<O extends Output = Output> = (
  handleOutput: O,
) => void

export const asArray = <T>(arr: T | T[]): T[] =>
  Array.isArray(arr) ? arr : [arr]

export function setHeaders(
  res: OutgoingMessage,
  headers?: Record<string, string | number>,
) {
  if (headers) {
    for (const [name, val] of Object.entries(headers)) {
      if (val != null) res.setHeader(name, val)
    }
  }
}

function decodeQueryParams(
  def: LexXrpcProcedure | LexXrpcQuery | LexXrpcSubscription,
  params: UndecodedParams,
): Params {
  const decoded: Params = {}
  for (const k in params) {
    const val = params[k]
    const property = def.parameters?.properties?.[k]
    if (property) {
      if (property.type === 'array') {
        const vals: (typeof val)[] = []
        decoded[k] = val
          ? vals
              .concat(val) // Cast to array
              .flatMap((v) => decodeQueryParam(property.items.type, v) ?? [])
          : undefined
      } else {
        decoded[k] = decodeQueryParam(property.type, val)
      }
    }
  }
  return decoded
}

export function decodeQueryParam(
  type: string,
  value: unknown,
): string | number | boolean | undefined {
  if (!value) {
    return undefined
  }
  if (type === 'string' || type === 'datetime') {
    return String(value)
  }
  if (type === 'float') {
    return Number(String(value))
  } else if (type === 'integer') {
    return parseInt(String(value), 10) || 0
  } else if (type === 'boolean') {
    return value === 'true'
  }
}

function getSearchParams(
  url?: string,
  opts?: { parseLoose?: boolean },
): URLSearchParams | undefined {
  if (!url) return undefined

  const queryStringIdx = url.indexOf('?')
  if (queryStringIdx === -1) return undefined

  const queryString = url.slice(queryStringIdx + 1)
  if (queryString.length === 0) return undefined

  const urlSearchParams = new URLSearchParams(queryString)

  if (opts?.parseLoose) {
    // @NOTE this is non-standard and should only be used for limited backwards-compatibility purposes.
    // Converts "foo[]=bar&foo[0]=baz" syntax into "foo=bar&foo=baz"

    // We cannot "delete()" while iterating. SO we'll first collect all keys
    // that need to be changed, then apply the changes after
    const toAppend = new URLSearchParams()
    const toDelete = new Set<string>()

    for (const [key, value] of urlSearchParams) {
      const match = key.endsWith(']') ? key.match(/^([^[]*)\[\d*\]$/) : null
      if (match) {
        toAppend.append(match[1], value)
        toDelete.add(key)
      }
    }

    for (const key of toDelete) {
      urlSearchParams.delete(key)
    }

    for (const [key, value] of toAppend) {
      urlSearchParams.append(key, value)
    }
  }

  return urlSearchParams
}

export function getQueryParams(
  req: IncomingMessage | ExpressRequest,
  opts?: { parseLoose?: boolean },
): UndecodedParams {
  const result: UndecodedParams = Object.create(null)
  const expressQuery = 'query' in req ? req.query : undefined

  const searchParams = getSearchParams(req.url, opts)
  if (!searchParams) {
    return expressQuery ?? result
  }

  if (searchParams.has('__proto__')) {
    // Prevent prototype pollution
    throw new InvalidRequestError(
      `Invalid query parameter: __proto__`,
      'InvalidQueryParameter',
    )
  }

  for (const key of searchParams.keys()) {
    const values = searchParams.getAll(key)
    result[key] = values.length === 1 ? values[0] : values
  }

  // Preserve Express's support for bracket-style query parameters in the
  // legacy Lexicons path, but let repeated standard params from the URL win so
  // Express/qs array limits cannot collapse them into numeric-keyed objects.
  if (expressQuery) {
    for (const [key, value] of Object.entries(expressQuery)) {
      if (!(key in result)) {
        result[key] = value
      }
    }
  }

  return result
}

export function createLexiconParamsVerifier<P extends Params = Params>(
  nsid: string,
  def: LexXrpcQuery | LexXrpcProcedure | LexXrpcSubscription,
  lexicons: Lexicons,
): ParamsVerifierInternal<P> {
  return (req) => {
    const queryParams = getQueryParams(req)
    const params = decodeQueryParams(def, queryParams)
    try {
      return lexicons.assertValidXrpcParams(nsid, params) as P
    } catch (cause) {
      // @NOTE WE historically did not check for specific error types here,
      throw new InvalidRequestError(String(cause), undefined, { cause })
    }
  }
}

export function createSchemaParamsVerifier<
  M extends l.Procedure | l.Query | l.Subscription,
>(
  ns: l.Main<M>,
  options?: RouteOptions,
): ParamsVerifierInternal<LexMethodParams<M>> {
  const schema = l.getMain(ns)
  const queryOpts = { parseLoose: options?.paramsParseLoose }
  return (req) => {
    const urlSearchParams =
      getSearchParams(req.url, queryOpts) ?? new URLSearchParams()
    try {
      const params = schema.parameters.fromURLSearchParams(urlSearchParams)
      return params as LexMethodParams<M>
    } catch (cause) {
      if (cause instanceof l.LexValidationError) {
        const message = `Invalid ${schema.nsid} params: ${cause.issues
          .map((issue) => issue.message)
          .join(', ')}`
        throw new InvalidRequestError(message, undefined, { cause })
      }
      throw cause
    }
  }
}

export function createLexiconInputVerifier<I extends Input = Input>(
  nsid: string,
  def: LexXrpcProcedure | LexXrpcQuery,
  options: RouteOptions,
  lexicons: Lexicons,
): InputVerifierInternal<I> {
  if (def.type === 'query' || !def.input) {
    return async (req) => {
      // @NOTE We allow (and ignore) "empty" bodies
      await assertEmptyBody(req)

      return undefined as I
    }
  }

  // Lexicon definition expects a request body

  const { input } = def
  const { blobLimit } = options

  const allowedEncodings = parseDefEncoding(input)
  const checkEncoding = allowedEncodings.includes(ENCODING_ANY)
    ? undefined // No need to check
    : (encoding: string) => allowedEncodings.includes(encoding)

  const bodyParser = createBodyParser(input.encoding, options)

  return async (req, res) => {
    if (getBodyPresence(req) === 'missing') {
      throw new InvalidRequestError(
        `A request body is expected but none was provided`,
      )
    }

    const reqEncoding = parseReqEncoding(req)
    if (checkEncoding && !checkEncoding(reqEncoding)) {
      throw new InvalidRequestError(
        `Wrong request encoding (Content-Type): ${reqEncoding}`,
      )
    }

    if (bodyParser) {
      await bodyParser(req, res)
    }

    if (input.schema) {
      try {
        const lexBody = req.body ? jsonToLexWithBlobRef(req.body) : req.body
        req.body = lexicons.assertValidXrpcInput(nsid, lexBody)
      } catch (cause) {
        throw new InvalidRequestError(
          cause instanceof Error ? cause.message : String(cause),
          undefined,
          { cause },
        )
      }
    }

    // if middleware already got the body, we pass that along as input
    // otherwise, we pass along a decoded readable stream
    const body = req.readableEnded ? req.body : decodeBodyStream(req, blobLimit)

    return { encoding: reqEncoding, body } as I
  }
}

export function createSchemaInputVerifier<M extends l.Procedure | l.Query>(
  ns: l.Main<M>,
  options: RouteOptions,
): InputVerifierInternal<LexMethodInput<M>> {
  const schema = l.getMain(ns)
  const { blobLimit } = options
  const jsonToLexOptions = Object.freeze({
    ...options.inputProcessingOptions,
    strict: options.inputProcessingOptions?.strict ?? false,
  })
  // @NOTE Unlike JSON decoding, schema validation stays strict unless the route
  // explicitly opts out (lex-schema's own default), so that malformed values
  // (datetimes, blob MIME types and sizes, …) are rejected on input.
  const parseOptions = Object.freeze({
    ...options.inputProcessingOptions,
    strict: options.inputProcessingOptions?.strict ?? true,
  })

  const input: l.Payload | undefined =
    'input' in schema ? schema.input : undefined

  if (!input?.encoding) {
    //
    return async (req) => {
      await assertEmptyBody(req)

      return undefined as LexMethodInput<M>
    }
  }

  const bodyParser = createBodyParser(input.encoding, options)

  return async (req, res) => {
    if (getBodyPresence(req) === 'missing') {
      throw new InvalidRequestError(
        `A request body is expected but none was provided`,
      )
    }

    const reqEncoding = parseReqEncoding(req)
    if (!input.matchesEncoding(reqEncoding)) {
      throw new InvalidRequestError(
        `Wrong request encoding (Content-Type): ${reqEncoding}`,
      )
    }

    if (bodyParser) {
      await bodyParser(req, res)
    }

    if (input.schema) {
      try {
        const lexBody = req.body
          ? jsonToLex(req.body, jsonToLexOptions)
          : req.body
        req.body = input.schema.parse(lexBody, parseOptions)
      } catch (cause) {
        throw new InvalidRequestError(
          cause instanceof Error ? cause.message : String(cause),
          undefined,
          { cause },
        )
      }
    }

    // if middleware already got the body, we pass that along as input
    // otherwise, we pass along a decoded readable stream
    const body = req.readableEnded ? req.body : decodeBodyStream(req, blobLimit)

    return { encoding: reqEncoding, body } as LexMethodInput<M>
  }
}

export function createLexiconOutputVerifier<O extends Output = Output>(
  nsid: string,
  def: LexXrpcProcedure | LexXrpcQuery,
  lexicons: Lexicons,
): OutputVerifierInternal<O> {
  const outputDef = def.output

  // Expects no output
  if (!outputDef) {
    return (handlerOutput) => {
      if (handlerOutput !== undefined) {
        throw new InternalServerError(
          `A response body was provided when none was expected`,
        )
      }
    }
  }

  // An output is expected
  return (handlerOutput) => {
    if (handlerOutput === undefined) {
      throw new InternalServerError(
        `A response body is expected but none was provided`,
      )
    }

    if (!('encoding' in handlerOutput)) {
      // Ensure handlerOutput is valid ErrorResult
      if ('status' in handlerOutput && handlerOutput.status >= 400) {
        return
      }

      throw new InternalServerError(`Invalid handler output: missing encoding`)
    }

    if (!('body' in handlerOutput)) {
      // Ensure handlerOutput is valid HandlerPipeThrough
      if ('stream' in handlerOutput || 'buffer' in handlerOutput) {
        return // Validation is ignored for pipe-through outputs
      }

      throw new InternalServerError(`Invalid handler output: missing body`)
    }

    // Fool-proofing (should not be necessary due to type system)
    const result = handlerSuccess.safeParse(handlerOutput)
    if (!result.success) {
      throw new InternalServerError(`Invalid handler output`, undefined, {
        cause: result.reason,
      })
    }

    // output mime
    const { encoding } = handlerOutput
    if (!isValidEncoding(outputDef, encoding)) {
      throw new InternalServerError(`Invalid response encoding: ${encoding}`)
    }

    // output schema
    try {
      lexicons.assertValidXrpcOutput(nsid, handlerOutput.body)
      // @TODO Since the output verifier is typically enabled in dev/tests and
      // disabled in production, we don't want to assign the (altered) output
      // back to the handlerOutput object, as this would cause different
      // behaviors between environments. Instead, we should compare the value
      // returned by assertValidXrpcOutput with the original output and throw if
      // they differ (indicating that the output was mutated during validation,
      // e.g. due to default values being applied).
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : 'Output body validation failed'
      throw new InternalServerError(message, undefined, { cause })
    }
  }
}

export function createSchemaOutputVerifier<M extends l.Procedure | l.Query>(
  ns: l.Main<M>,
): OutputVerifierInternal<LexMethodOutput<M>> {
  const outputSchema = l.getMain(ns).output
  return (handlerOutput) => {
    // @NOTE If the user of the lib wants to return an output that doesn't
    // conform to the schema, they can use HandlerPipeThrough return types
    if (!outputSchema.matchesEncoding(handlerOutput?.encoding)) {
      throw new InternalServerError('Output encoding mismatch')
    }
    if (outputSchema.schema) {
      const result = outputSchema.schema.safeValidate(handlerOutput?.body)
      if (!result.success) {
        throw new InternalServerError(result.reason.message, undefined, {
          cause: result.reason,
        })
      }
    } else if (!outputSchema.encoding && handlerOutput?.body !== undefined) {
      throw new InternalServerError('Output body not expected')
    }
  }
}

export function parseReqEncoding(req: IncomingMessage): string {
  const encoding = normalizeMime(req.headers['content-type'])
  if (encoding) return encoding
  throw new InvalidRequestError(
    `Request encoding (Content-Type) required but not provided`,
  )
}

function normalizeMime(v?: string): string | null {
  if (!v) return null
  const fullType = contentType(v)
  if (!fullType) return null
  const shortType = fullType.split(';')[0]
  if (!shortType) return null
  return shortType
}

const ENCODING_ANY = '*/*'

function parseDefEncoding({ encoding }: LexXrpcBody) {
  return encoding.split(',').map(trimString)
}

function trimString(str: string): string {
  return str.trim()
}

function isValidEncoding(output: LexXrpcBody, encoding?: string) {
  if (!encoding) return false

  const normalized = normalizeMime(encoding)
  if (!normalized) return false

  const allowed = parseDefEncoding(output)
  if (!allowed.length) return false

  if (allowed.includes(ENCODING_ANY)) return true
  if (allowed.includes(normalized)) return true

  // Check for wildcard matches (e.g. normalized=application/json, allowed=application/*)
  for (const allowedEnc of allowed) {
    if (
      allowedEnc.endsWith('/*') &&
      normalized.startsWith(allowedEnc.slice(0, -1))
    ) {
      return true
    }
  }

  return false
}

type BodyPresence = 'missing' | 'empty' | 'present'

function getBodyPresence(req: IncomingMessage): BodyPresence {
  if (req.headers['transfer-encoding'] != null) return 'present'
  if (req.headers['content-length'] === '0') return 'empty'
  if (req.headers['content-length'] != null) return 'present'
  return 'missing'
}

async function assertEmptyBody(req: IncomingMessage): Promise<void> {
  const presence = getBodyPresence(req)
  if (presence !== 'present') return
  if (req.headers['transfer-encoding'] == null) {
    throw new InvalidRequestError(
      `A request body was provided when none was expected`,
    )
  }

  // @NOTE Transfer-Encoding only signals framing; a chunked body may be empty.
  let hasData = false
  try {
    for await (const chunk of req) {
      if (chunk.length > 0) hasData = true
    }
  } catch (cause) {
    throw new InvalidRequestError(
      'Failed to process unexpected request body',
      undefined,
      { cause },
    )
  }

  if (hasData) {
    throw new InvalidRequestError(
      `A request body was provided when none was expected`,
    )
  }
}

function createBodyParser(inputEncoding: string, options: RouteOptions) {
  if (inputEncoding === ENCODING_ANY) {
    // When the lexicon's input encoding is */*, the handler will determine how to process it
    return
  }
  const { jsonLimit, textLimit } = options
  const jsonParser = bodyParser.json({ limit: jsonLimit })
  const textParser = bodyParser.text({ limit: textLimit })
  // Transform json and text parser middlewares into a single function
  return (req: ExpressRequest, res: ExpressResponse) => {
    return new Promise<void>((resolve, reject) => {
      jsonParser(req, res, (err) => {
        if (err) return reject(XRPCError.fromError(err))
        textParser(req, res, (err) => {
          if (err) return reject(XRPCError.fromError(err))
          resolve()
        })
      })
    })
  }
}

function decodeBodyStream(
  req: IncomingMessage,
  maxSize: number | undefined,
): Readable {
  const contentEncoding = req.headers['content-encoding']
  const contentLength = req.headers['content-length']

  const contentLengthParsed = contentLength
    ? parseInt(contentLength, 10)
    : undefined

  if (Number.isNaN(contentLengthParsed)) {
    throw new XRPCError(ResponseType.InvalidRequest, 'invalid content-length')
  }

  if (
    maxSize !== undefined &&
    contentLengthParsed !== undefined &&
    contentLengthParsed > maxSize
  ) {
    throw new XRPCError(
      ResponseType.PayloadTooLarge,
      'request entity too large',
    )
  }

  let transforms: Duplex[]
  try {
    transforms = createDecoders(contentEncoding, {
      maxSize,
      maxSizeError: () =>
        new XRPCError(ResponseType.PayloadTooLarge, 'request entity too large'),
    })
  } catch (cause) {
    throw new XRPCError(
      ResponseType.UnsupportedMediaType,
      'unsupported content-encoding',
      undefined,
      { cause },
    )
  }

  return transforms.length > 0
    ? (pipeline([req, ...transforms], () => {}) as Duplex)
    : req
}

export function serverTimingHeader(timings: ServerTiming[]) {
  return timings
    .map((timing) => {
      let header = timing.name
      if (timing.duration) header += `;dur=${timing.duration}`
      if (timing.description) header += `;desc="${timing.description}"`
      return header
    })
    .join(', ')
}

export class ServerTimer implements ServerTiming {
  public duration?: number
  private startMs?: number
  constructor(
    public name: string,
    public description?: string,
  ) {}
  start() {
    this.startMs = Date.now()
    return this
  }
  stop() {
    assert(this.startMs, "timer hasn't been started")
    this.duration = Date.now() - this.startMs
    return this
  }
}

export interface ServerTiming {
  name: string
  duration?: number
  description?: string
}

const kNsid = Symbol('nsid')
type Nsid = string & { [kNsid]: true }

export function parseReqNsid(req: ExpressRequest | IncomingMessage): Nsid {
  const nsid = extractReqNsid(req)
  if (nsid) return nsid
  throw new InvalidRequestError('invalid xrpc path')
}

export function extractReqNsid(
  req: ExpressRequest | IncomingMessage,
): Nsid | undefined {
  const reqWithNsid = req as typeof req & { [kNsid]?: Nsid }
  if (kNsid in reqWithNsid) return reqWithNsid[kNsid]
  const nsid = extractUrlNsid(
    'originalUrl' in req ? req.originalUrl : req.url || '/',
  )
  reqWithNsid[kNsid] = nsid
  return nsid
}

export function extractUrlNsid(url: string): Nsid | undefined {
  // /!\ Hot path

  if (
    // Ordered by likelihood of failure
    url.length <= 6 ||
    url[5] !== '/' ||
    url[4] !== 'c' ||
    url[3] !== 'p' ||
    url[2] !== 'r' ||
    url[1] !== 'x' ||
    url[0] !== '/'
  ) {
    return undefined
  }

  const startOfNsid = 6

  let curr = startOfNsid
  let char: number
  let alphaNumRequired = true
  for (; curr < url.length; curr++) {
    char = url.charCodeAt(curr)
    if (
      (char >= 48 && char <= 57) || // 0-9
      (char >= 65 && char <= 90) || // A-Z
      (char >= 97 && char <= 122) // a-z
    ) {
      alphaNumRequired = false
    } else if (char === 45 /* "-" */ || char === 46 /* "." */) {
      if (alphaNumRequired) {
        return undefined
      }
      alphaNumRequired = true
    } else if (char === 47 /* "/" */) {
      // Allow trailing slash (next char is either EOS or "?")
      if (curr === url.length - 1 || url.charCodeAt(curr + 1) === 63) {
        break
      }
      return undefined
    } else if (char === 63 /* "?"" */) {
      break
    } else {
      return undefined
    }
  }

  // last char was one of: '-', '.', '/'
  if (alphaNumRequired) {
    return undefined
  }

  // A domain name consists of minimum two characters
  if (curr - startOfNsid < 2) {
    return undefined
  }

  // @TODO check max length of nsid

  return url.slice(startOfNsid, curr) as Nsid
}

export function withAbortHandling<
  const TReq extends IncomingMessage,
  const TRes extends ServerResponse,
  const TThis = null,
>(
  handler: (
    this: TThis,
    signal: AbortSignal,
    req: TReq,
    res: TRes,
    next: NextFunction,
  ) => PromiseLike<void>,
): (this: TThis, req: TReq, res: TRes, next: NextFunction) => Promise<void> {
  return async function (req, res, next) {
    // Response was already destroyed, no need to proceed.
    if (res.destroyed) return

    const controller = new AbortController()

    const onClose = () => controller.abort()

    // signal.aborted means that the client is no longer able to receive data
    // (typically because the response was fully sent, or because the client
    // disconnected)
    res.once('close', onClose)

    const { signal } = controller
    try {
      await handler.call(this, signal, req, res, next)
    } catch (err) {
      // Once the client has disconnected the socket is closed and no
      // response is deliverable, so we don't forward the rejection. We key on
      // the abort flag rather than the error's type on purpose: cancellation
      // surfaces in different shapes (fetch AbortError, Connect-RPC "canceled"
      // ConnectError, ...) and matching on one would miss the others. The
      // signal is also aborted once the response was fully sent, which is not
      // a disconnect: an error thrown after that is forwarded. The error is
      // still logged so a genuine error racing with a disconnect leaves a
      // trace rather than vanishing.
      if (signal.aborted && !res.writableFinished && !res.errored) {
        getLogger(req).info({ err }, 'request aborted after client disconnect')
      } else {
        // Calling "next" so that the "createErrorMiddleware" can handle (and
        // log) the error.

        // Express will not call the next middleware (errorMiddleware in this case)
        // if the value passed to next is false-y (e.g. null, undefined, 0).
        // Hence we replace it with an InternalServerError, in case something used
        // `throw undefined` or similar.
        const error = err instanceof Error ? err : XRPCError.fromError(err)

        next(error)
      }
    }
  }
}
