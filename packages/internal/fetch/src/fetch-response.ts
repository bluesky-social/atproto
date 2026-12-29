import { type Transformer, pipe } from '@atproto-labs/pipe'
import { cancelBody } from './cancel-body.js'
import { FetchError } from './fetch-error.js'
import type { Json } from './json.js'
import { TransformedResponse } from './transformed-response.js'
import {
  MaxBytesTransformStream,
  ifString,
  logCancellationError,
} from './util.js'

/**
 * media-type     = type "/" subtype *( ";" parameter )
 * type           = token
 * subtype        = token
 * token          = 1*<any CHAR except CTLs or separators>
 * separators     = "(" | ")" | "<" | ">" | "@"
 *                | "," | ";" | ":" | "\" | <">
 *                | "/" | "[" | "]" | "?" | "="
 *                | "{" | "}" | SP | HT
 * CTL            = <any US-ASCII control character (octets 0 - 31) and DEL (127)>
 * SP             = <US-ASCII SP, space (32)>
 * HT             = <US-ASCII HT, horizontal-tab (9)>
 * @note The type, subtype, and parameter attribute names are case-insensitive.
 * @see {@link https://datatracker.ietf.org/doc/html/rfc2616#autoid-23}
 */
const JSON_MIME = /^application\/(?:[^()<>@,;:/[\]\\?={} \t]+\+)?json$/i

export type ResponseTransformer = Transformer<Response>
export type ResponseMessageGetter = Transformer<Response, string | undefined>

export class FetchResponseError extends FetchError {
  constructor(
    public readonly response: Response,
    statusCode: number = response.status,
    message: string = response.statusText,
    options?: ErrorOptions,
  ) {
    super(statusCode, message, options)
  }

  static async from(
    response: Response,
    customMessage: string | ResponseMessageGetter = extractResponseMessage,
    statusCode = response.status,
    options?: ErrorOptions,
  ) {
    const message =
      typeof customMessage === 'string'
        ? customMessage
        : typeof customMessage === 'function'
          ? await customMessage(response)
          : undefined

    return new FetchResponseError(response, statusCode, message, options)
  }
}

const extractResponseMessage: ResponseMessageGetter = async (response) => {
  const mimeType = extractMime(response)
  if (!mimeType) return undefined

  try {
    if (mimeType === 'text/plain') {
      return await response.text()
    } else if (JSON_MIME.test(mimeType)) {
      const json: unknown = await response.json()

      if (typeof json === 'string') return json
      if (typeof json === 'object' && json != null) {
        if ('error_description' in json) {
          const errorDescription = ifString(json.error_description)
          if (errorDescription) return errorDescription
        }

        if ('error' in json) {
          const error = ifString(json.error)
          if (error) return error
        }

        if ('message' in json) {
          const message = ifString(json.message)
          if (message) return message
        }
      }
    }
  } catch {
    // noop
  }

  return undefined
}

export async function peekJson(
  response: Response,
  maxSize = Infinity,
): Promise<undefined | Json> {
  const type = extractMime(response)
  if (type !== 'application/json') return undefined
  checkLength(response, maxSize)

  // 1) Clone the response so we can consume the body
  const clonedResponse = response.clone()

  // Note: some runtimes (e.g. react-native) don't expose a body property. In
  // that case, we only rely on the Content-Length check above.
  if (!clonedResponse.body || maxSize === Infinity) {
    return clonedResponse.json()
  }

  // 2) Read the body, making sure it is not too large. This reads the stream
  // directly rather than wrapping it in a TransformedResponse, because the
  // global Response is not always able to wrap a ReadableStream (e.g.
  // react-native's whatwg-fetch polyfill, used alongside Expo's fetch).
  const bytes = await readStreamBytes(clonedResponse.body, maxSize)
  if (!bytes) {
    throw new FetchResponseError(response, 502, 'Response too large')
  }

  // 3) Parse the JSON
  return JSON.parse(new TextDecoder().decode(bytes))
}

/**
 * @returns the stream's bytes, or `null` (after cancelling the stream) if it
 * holds more than `maxBytes`.
 */
async function readStreamBytes(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let length = 0

  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    length += r.value.byteLength
    if (length > maxBytes) {
      // Don't await: when the stream is a branch of a clone()'s tee, the
      // promise only settles once the other branch is consumed or cancelled.
      reader.cancel().catch(logCancellationError)
      return null
    }
    chunks.push(r.value)
  }

  if (chunks.length === 1) return chunks[0]!

  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

export function checkLength(response: Response, maxBytes: number) {
  // Note: negation accounts for invalid value types (NaN, non numbers)
  if (!(maxBytes >= 0)) {
    throw new TypeError('maxBytes must be a non-negative number')
  }
  const length = extractLength(response)
  if (length != null && length > maxBytes) {
    throw new FetchResponseError(response, 502, 'Response too large')
  }
  return length
}

export function extractLength(response: Response) {
  const contentLength = response.headers.get('Content-Length')
  if (contentLength == null) return undefined
  if (!/^\d+$/.test(contentLength)) {
    throw new FetchResponseError(response, 502, 'Invalid Content-Length')
  }
  const length = Number(contentLength)
  if (!Number.isSafeInteger(length)) {
    throw new FetchResponseError(response, 502, 'Content-Length too large')
  }
  return length
}

export function extractMime(response: Response) {
  const contentType = response.headers.get('Content-Type')
  if (contentType == null) return undefined

  return contentType.split(';', 1)[0]!.trim()
}

/**
 * If the transformer results in an error, ensure that the response body is
 * consumed as, in some environments (Node 👀), the response will not
 * automatically be GC'd.
 *
 * @see {@link https://undici.nodejs.org/#/?id=garbage-collection}
 * @param [onCancellationError] - Callback to handle any async body cancelling
 * error. Defaults to logging the error. Do not use `null` if the request is
 * cloned.
 */
export function cancelBodyOnError<T>(
  transformer: Transformer<Response, T>,
  onCancellationError: null | ((err: unknown) => void) = logCancellationError,
): (response: Response) => Promise<T> {
  return async (response) => {
    try {
      return await transformer(response)
    } catch (err) {
      await cancelBody(response, onCancellationError ?? undefined)
      throw err
    }
  }
}

export type FetchOkProcessorOptions = FetchOkTransformerOptions
export function fetchOkProcessor(
  options?: FetchOkProcessorOptions,
): ResponseTransformer {
  return cancelBodyOnError((response) => {
    return fetchOkTransformer(response, options)
  })
}

export type FetchOkTransformerOptions = {
  customMessage?: string | ResponseMessageGetter
  /**
   * The only status codes accepted.
   * @default any 2xx status ({@link Response.ok})
   */
  statusCodes?: readonly number[]
}
export async function fetchOkTransformer(
  response: Response,
  options?: FetchOkTransformerOptions,
) {
  const accepted = options?.statusCodes
    ? options.statusCodes.includes(response.status)
    : response.ok
  if (accepted) return response
  throw await FetchResponseError.from(response, options?.customMessage)
}

export function fetchMaxSizeProcessor(maxBytes: number): ResponseTransformer {
  if (maxBytes === Infinity) return (response) => response
  if (!Number.isFinite(maxBytes) || maxBytes < 0) {
    throw new TypeError('maxBytes must be a 0, Infinity or a positive number')
  }
  return cancelBodyOnError((response) => {
    return fetchResponseMaxSizeChecker(response, maxBytes)
  })
}

export function fetchResponseMaxSizeChecker(
  response: Response,
  maxBytes: number,
): Response {
  if (maxBytes === Infinity) return response
  checkLength(response, maxBytes)

  // React Native can't wrap the body (see TransformedResponse.canWrap): only
  // the Content-Length header is checked there.
  if (!TransformedResponse.canWrap(response)) return response

  const transform = new MaxBytesTransformStream(
    maxBytes,
    () => new FetchResponseError(response, 502, 'Response too large'),
  )
  return new TransformedResponse(response, transform)
}

export type MimeTypeCheckFn = (mimeType: string) => boolean
export type MimeTypeCheck = string | RegExp | MimeTypeCheckFn

export function fetchTypeProcessor(
  expectedMime: MimeTypeCheck,
  contentTypeRequired = true,
): ResponseTransformer {
  const isExpected: MimeTypeCheckFn =
    typeof expectedMime === 'string'
      ? (mimeType) => mimeType === expectedMime
      : expectedMime instanceof RegExp
        ? (mimeType) => expectedMime.test(mimeType)
        : expectedMime

  return cancelBodyOnError((response) => {
    return fetchResponseTypeChecker(response, isExpected, contentTypeRequired)
  })
}

export async function fetchResponseTypeChecker(
  response: Response,
  isExpectedMime: MimeTypeCheckFn,
  contentTypeRequired = true,
): Promise<Response> {
  const mimeType = extractMime(response)
  if (mimeType) {
    if (!isExpectedMime(mimeType.toLowerCase())) {
      throw await FetchResponseError.from(
        response,
        `Unexpected response Content-Type (${mimeType})`,
        502,
      )
    }
  } else if (contentTypeRequired) {
    throw await FetchResponseError.from(
      response,
      'Missing response Content-Type header',
      502,
    )
  }

  return response
}

export type ParsedJsonResponse<T = Json> = {
  response: Response
  json: T
}

export async function fetchResponseJsonTransformer<T = Json>(
  response: Response,
): Promise<ParsedJsonResponse<T>> {
  // Errors while reading the body (size limit, abort, network failure) are not
  // parse errors: let them propagate as they are.
  const text = await response.text()

  try {
    const json = JSON.parse(text) as T
    return { response, json }
  } catch (cause) {
    throw new FetchResponseError(
      response,
      502,
      'Unable to parse response as JSON',
      { cause },
    )
  }
}

export function fetchJsonProcessor<T = Json>(
  expectedMime: MimeTypeCheck = JSON_MIME,
  contentTypeRequired = true,
): Transformer<Response, ParsedJsonResponse<T>> {
  return pipe(
    fetchTypeProcessor(expectedMime, contentTypeRequired),
    cancelBodyOnError(fetchResponseJsonTransformer<T>),
  )
}

export type SyncValidationSchema<S, P = unknown> = {
  parse(value: unknown, params?: P): S
}

export type AsyncValidationSchema<S, P = unknown> = {
  parseAsync(value: unknown, params?: P): Promise<S>
}

export function fetchJsonValidatorProcessor<S, P = unknown>(
  schema: SyncValidationSchema<S, P> | AsyncValidationSchema<S, P>,
  params?: P,
): Transformer<ParsedJsonResponse, S> {
  if ('parseAsync' in schema && typeof schema.parseAsync === 'function') {
    return async (jsonResponse: ParsedJsonResponse): Promise<S> =>
      schema.parseAsync(jsonResponse.json, params)
  }

  if ('parse' in schema && typeof schema.parse === 'function') {
    return async (jsonResponse: ParsedJsonResponse): Promise<S> =>
      schema.parse(jsonResponse.json, params)
  }

  // Needed for type safety (and allows fool proofing the usage of this function)
  throw new TypeError('Invalid schema')
}

/** @note Use {@link fetchJsonValidatorProcessor} instead */
export const fetchJsonZodProcessor = fetchJsonValidatorProcessor
