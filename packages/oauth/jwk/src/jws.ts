import {
  base64urlByteLength,
  base64urlDecode,
  base64urlEncode,
} from './base64url.js'
import {
  JoseError,
  JwsInvalidError,
  JwtCreateError,
  JwtInvalidError,
} from './errors.js'
import type { PublicJwk } from './jwk.js'
import type { JwtClaimsSet } from './jwt-verify.js'
import type { SignedJwt } from './jwt.js'
import { isNumericDate } from './numeric-date.js'
import { utf8DecodeStrict, utf8Encode } from './utf8.js'
import type { Awaitable } from './util.js'

export const DEFAULT_MAX_JWS_LENGTH = 32 * 1024

/**
 * A JWS Protected Header whose syntax has been checked (RFC 7515 §4): "alg" is
 * a non-empty string, "typ", "kid" and "cty" are strings, "crit" is a list of
 * strings and "jwk" an object. Policy (allowed algorithms, "crit" extensions,
 * the key in "jwk", …) is applied by the verifier.
 */
export type JwsHeader = Readonly<{
  alg: string
  typ?: string
  kid?: string
  cty?: string
  crit?: readonly string[]
  jwk?: PublicJwk
  [param: string]: unknown
}>

export interface ParsedCompactJws {
  /** Frozen; syntax checked, policy not yet applied */
  readonly header: JwsHeader
  /** The payload is only decoded once the signature is verified. */
  readonly payloadB64: string
  /** ASCII bytes of `${header}.${payload}` */
  readonly signingInput: Uint8Array<ArrayBuffer>
  readonly signature: Uint8Array<ArrayBuffer>
}

/**
 * Parses a compact JWS (RFC 7515 §7.1) without verifying it: at most
 * `maxLength` characters, three non-empty canonical base64url segments, and a
 * header that is a JSON object (strict UTF-8, no byte order mark, no duplicate
 * member names at any depth).
 *
 * @throws {JwsInvalidError} if the token is malformed
 * @throws {Error} if `maxLength` is not a positive safe integer
 */
export function parseCompactJws(
  token: string,
  options?: { maxLength?: number },
): ParsedCompactJws {
  const maxLength = options?.maxLength ?? DEFAULT_MAX_JWS_LENGTH
  if (!Number.isSafeInteger(maxLength) || maxLength <= 0) {
    throw new Error('"maxLength" must be a positive safe integer')
  }

  if (typeof token !== 'string') {
    throw new JwsInvalidError('Compact JWS must be a string')
  }
  if (token.length > maxLength) {
    throw new JwsInvalidError('Compact JWS is too long')
  }

  const headerEnd = token.indexOf('.')
  const payloadEnd = headerEnd === -1 ? -1 : token.indexOf('.', headerEnd + 1)
  if (
    headerEnd <= 0 ||
    payloadEnd <= headerEnd + 1 ||
    payloadEnd === token.length - 1 ||
    token.indexOf('.', payloadEnd + 1) !== -1
  ) {
    throw new JwsInvalidError('Invalid Compact JWS')
  }

  const headerBytes = base64urlDecode(token.slice(0, headerEnd))
  if (!headerBytes) {
    throw new JwsInvalidError('JWS Protected Header is not canonical base64url')
  }

  const payloadB64 = token.slice(headerEnd + 1, payloadEnd)
  if (base64urlByteLength(payloadB64) === null) {
    throw new JwsInvalidError('JWS Payload is not canonical base64url')
  }

  const signature = base64urlDecode(token.slice(payloadEnd + 1))
  if (!signature) {
    throw new JwsInvalidError('JWS Signature is not canonical base64url')
  }

  const header = parseJsonObject(
    headerBytes,
    JwsInvalidError,
    'JWS Protected Header',
  )
  checkHeaderSyntax(header, JwsInvalidError)

  // Shallow, plus the members verifiers read
  if (header.jwk !== undefined) Object.freeze(header.jwk)
  if (header.crit !== undefined) Object.freeze(header.crit)
  Object.freeze(header)

  return Object.freeze({
    header: header as JwsHeader,
    payloadB64,
    signingInput: asciiBytes(token, payloadEnd),
    signature,
  })
}

/**
 * Decodes the payload of a compact JWS as a JWT Claims Set: strict UTF-8 with
 * no byte order mark, a JSON object with no duplicate member names. Claims are
 * not validated.
 *
 * @throws {JwtInvalidError} if the payload is not a JSON object
 */
export function decodeJwsPayload(
  jws: Pick<ParsedCompactJws, 'payloadB64'>,
): JwtClaimsSet {
  const bytes = base64urlDecode(jws.payloadB64)
  if (!bytes) {
    throw new JwtInvalidError('JWT Claims Set is not canonical base64url')
  }
  return parseJsonObject(bytes, JwtInvalidError, 'JWT Claims Set')
}

/**
 * Builds a compact JWS from a header and a JWT Claims Set. The header must pass
 * the syntax checks of {@link parseCompactJws}, and "exp", "iat" and "nbf",
 * when present, must be NumericDates our own validator accepts.
 *
 * @throws {JwtCreateError} if the header or payload is invalid, or `sign`
 * fails with anything but a {@link JoseError}, which passes through
 */
export async function encodeCompactJws(
  header: Readonly<{ alg: string; [param: string]: unknown }>,
  payload: Readonly<Record<string, unknown>>,
  sign: (signingInput: Uint8Array<ArrayBuffer>) => Awaitable<Uint8Array>,
): Promise<SignedJwt> {
  const headerJson = stringifyObject(header, 'header')
  checkHeaderSyntax(JSON.parse(headerJson), JwtCreateError)

  const payloadJson = stringifyObject(payload, 'payload')
  // @NOTE Checked on what is signed: "toJSON" or a non-plain object can make
  // it differ from `payload`
  const claims = JSON.parse(payloadJson) as Record<string, unknown>
  for (const claim of ['exp', 'iat', 'nbf'] as const) {
    if (claims[claim] !== undefined && !isNumericDate(claims[claim])) {
      throw new JwtCreateError(`Invalid "${claim}" claim`)
    }
  }

  const signingInput = `${base64urlEncode(utf8Encode(headerJson))}.${base64urlEncode(utf8Encode(payloadJson))}`

  let signature: unknown
  try {
    signature = await sign(asciiBytes(signingInput, signingInput.length))
  } catch (cause) {
    if (cause instanceof JoseError) throw cause
    throw new JwtCreateError(undefined, { cause })
  }
  if (!(signature instanceof Uint8Array)) {
    throw new JwtCreateError('Signing returned no signature')
  }

  return `${signingInput}.${base64urlEncode(signature)}` as SignedJwt
}

type JoseErrorClass = new (message?: string, options?: ErrorOptions) => Error

function checkHeaderSyntax(
  header: Record<string, unknown>,
  ErrorClass: JoseErrorClass,
): void {
  const { alg, typ, kid, cty, crit, jwk } = header
  if (typeof alg !== 'string' || alg.length === 0) {
    throw new ErrorClass(
      'JWS "alg" (Algorithm) Header Parameter missing or invalid',
    )
  }
  if (typ !== undefined && typeof typ !== 'string') {
    throw new ErrorClass('JWS "typ" (Type) Header Parameter must be a string')
  }
  if (kid !== undefined && (typeof kid !== 'string' || kid.length === 0)) {
    throw new ErrorClass(
      'JWS "kid" (Key ID) Header Parameter must be a non-empty string',
    )
  }
  if (cty !== undefined && typeof cty !== 'string') {
    throw new ErrorClass(
      'JWS "cty" (Content Type) Header Parameter must be a string',
    )
  }
  if (crit !== undefined && !isCritList(crit)) {
    throw new ErrorClass(
      'JWS "crit" (Critical) Header Parameter must be a non-empty array of distinct non-empty strings',
    )
  }
  if (jwk !== undefined && !isPlainObject(jwk)) {
    throw new ErrorClass(
      'JWS "jwk" (JSON Web Key) Header Parameter must be an object',
    )
  }
}

function isCritList(value: unknown): value is readonly string[] {
  if (!Array.isArray(value) || value.length === 0) return false

  // @NOTE Linear: this runs on every token, before any crypto
  const seen = new Set<string>()
  for (const name of value) {
    if (typeof name !== 'string' || name.length === 0 || seen.has(name)) {
      return false
    }
    seen.add(name)
  }
  return true
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function parseJsonObject(
  bytes: Uint8Array,
  ErrorClass: JoseErrorClass,
  what: string,
): Record<string, unknown> {
  let text: string
  try {
    text = utf8DecodeStrict(bytes)
  } catch (cause) {
    throw new ErrorClass(`${what} is not valid UTF-8`, { cause })
  }

  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (cause) {
    throw new ErrorClass(`${what} is not valid JSON`, { cause })
  }

  if (!isPlainObject(value)) {
    throw new ErrorClass(`${what} must be a top-level JSON object`)
  }
  if (hasDuplicateMemberNames(text)) {
    throw new ErrorClass(`${what} must not contain duplicate member names`)
  }

  return value
}

/**
 * Whether any object in a JSON text (which `JSON.parse` already accepted) has
 * two members of the same name. `JSON.parse` silently keeps the last one.
 *
 * @note Iterative: a token nests up to ~12,000 levels, deeper than a recursive
 * walk can go without a `RangeError`.
 */
export function hasDuplicateMemberNames(text: string): boolean {
  // The names seen so far in each open object, or null for an open array
  const stack: (Set<string> | null)[] = []

  for (let i = 0; i < text.length; i++) {
    const char = text.charCodeAt(i)
    if (char === 0x22 /* " */) {
      const start = i
      let escaped = false
      for (i++; i < text.length && text.charCodeAt(i) !== 0x22; i++) {
        if (text.charCodeAt(i) === 0x5c /* \ */) {
          escaped = true
          i++
        }
      }

      const names = stack[stack.length - 1]
      if (names) {
        let next = i + 1
        while (next < text.length && text.charCodeAt(next) <= 0x20) next++
        if (text.charCodeAt(next) === 0x3a /* : */) {
          const name: string = escaped
            ? JSON.parse(text.slice(start, i + 1))
            : text.slice(start + 1, i)
          if (names.has(name)) return true
          names.add(name)
        }
      }
    } else if (char === 0x7b /* { */) {
      stack.push(new Set())
    } else if (char === 0x5b /* [ */) {
      stack.push(null)
    } else if (char === 0x7d /* } */ || char === 0x5d /* ] */) {
      stack.pop()
    }
  }

  return false
}

/**
 * The JSON data a JWT header or payload serializes to, which is what is signed:
 * `toJSON()` applies, and `undefined` members are dropped.
 *
 * @throws {JwtCreateError} if it cannot be serialized, or is not a JSON object
 */
export function toJsonObject(
  value: Readonly<Record<string, unknown>>,
  what: string,
): Record<string, unknown> {
  return JSON.parse(stringifyObject(value, what))
}

function stringifyObject(
  value: Readonly<Record<string, unknown>>,
  what: string,
): string {
  let json: string | undefined
  try {
    json = isPlainObject(value) ? JSON.stringify(value) : undefined
  } catch (cause) {
    throw new JwtCreateError(`Unable to serialize the JWT ${what}`, { cause })
  }
  if (json === undefined || json.charCodeAt(0) !== 0x7b /* { */) {
    throw new JwtCreateError(`The JWT ${what} must be a JSON object`)
  }
  return json
}

/**
 * The first `length` characters of an ASCII string, as bytes.
 */
function asciiBytes(value: string, length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(length)
  for (let i = 0; i < length; i++) bytes[i] = value.charCodeAt(i)
  return bytes
}
