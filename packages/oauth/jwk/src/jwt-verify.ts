import {
  JwsAlgorithmNotAllowedError,
  JwsInvalidError,
  JwsUnsupportedError,
  JwtClaimError,
  JwtExpiredError,
} from './errors.js'
import { type JwsAlgorithm, isJwsAlgorithm } from './jws-algorithms.js'
import {
  type JwsHeader,
  type ParsedCompactJws,
  decodeJwsPayload,
  parseCompactJws,
} from './jws.js'
import { isNumericDate } from './numeric-date.js'
import type { RequiredKey } from './util.js'

/**
 * The accepted "typ" header values, compared as jose does (RFC 7515 §4.1.9):
 * case-insensitively, with "application/" prepended to a value that has no
 * "/". `null` means untyped: "typ" absent or "JWT".
 */
export type JwtTypCheck = string | null | readonly (string | null)[]

export type JwtAudienceCheck =
  /** Any match (RFC 7519 §4.1.3) */
  | string
  | readonly string[]
  /** The only value: a string, or a 1-element array (RFC 10070 §4) */
  | { readonly sole: string }
  /** Any "aud" value for which the function returns true */
  | ((aud: string) => boolean)
  /** The caller checks "aud" itself (explicit opt-out) */
  | null

export type VerifyOptions<C extends string = never> = {
  /** Required (RFC 8725 §3.11) */
  typ: JwtTypCheck
  /** Required (RFC 8725 §3.9) */
  audience: JwtAudienceCheck
  /** Intersected with the key's algorithms. Required for untrusted keys. */
  algorithms?: readonly JwsAlgorithm[]
  issuer?: string | readonly string[]
  subject?: string
  /** Claims that must be present, and not `null` */
  requiredClaims?: readonly C[]
  /** Reject a token without "kid" before any crypto */
  requireKid?: boolean
  /** Recognised "crit" extensions. Defaults to none. */
  crit?: readonly string[]
  /** In whole seconds. Defaults to 0. */
  clockTolerance?: number
  /** In whole seconds. Requires "iat"; "exp" is then optional. */
  maxTokenAge?: number
  /** In whole seconds. Requires "iat" and "exp", with exp - iat <= maxLifetime. */
  maxLifetime?: number
  /**
   * Skips the "exp" check, and the "iat" ≤ "exp" and "nbf" ≤ "exp" checks. The
   * "nbf" and "iat" checks still apply.
   */
  ignoreExpiration?: boolean
  /** In characters. Defaults to 32 KiB. */
  maxLength?: number
  currentDate?: Date
}

export type JwtRegisteredClaims = {
  iss?: string
  sub?: string
  aud?: string | readonly [string, ...string[]]
  exp?: number
  nbf?: number
  iat?: number
  jti?: string
}

/**
 * The payload of a verified JWT: registered claims are type-checked, every
 * other claim is the caller's to validate.
 */
export type JwtClaimsSet = Readonly<
  JwtRegisteredClaims & { [claim: string]: unknown }
>

export type VerifyResult<C extends string = never> = {
  protectedHeader: JwsHeader
  payload: RequiredKey<JwtClaimsSet, C>
  /**
   * The first epoch second (an integer) at which these options reject the
   * token: use it as the replay TTL, never the raw "exp". `Infinity` only with
   * `ignoreExpiration` and no `maxTokenAge`.
   */
  acceptableUntil: number
}

// @NOTE Everything below is module-internal: the verifiers (JwsKey, Keyset and
// the untrusted-key verifiers) are its only callers.

/**
 * Checks the options every verifier takes, before anything else. A bad option
 * is a caller bug: it throws a plain `Error`, never a `TypeError` or a
 * {@link JoseError}, so that no call site mistakes it for a bad token.
 *
 * @throws {Error} if an option is invalid
 */
export function checkVerifyOptions(options: VerifyOptions<string>): void {
  if (options === null || typeof options !== 'object') {
    throw new Error('JWT verify options are required')
  }

  const { typ, audience, currentDate } = options

  if (
    !(isArray(typ) ? typ.length > 0 && typ.every(isTypValue) : isTypValue(typ))
  ) {
    throw new Error('The "typ" verify option is required')
  }
  if (!isAudienceCheck(audience)) {
    throw new Error('The "audience" verify option is required')
  }

  checkSeconds(options.clockTolerance, 'clockTolerance')
  checkSeconds(options.maxTokenAge, 'maxTokenAge')
  checkSeconds(options.maxLifetime, 'maxLifetime')

  // @NOTE Read for truthiness: a string such as "false" would disable a check
  checkBoolean(options.ignoreExpiration, 'ignoreExpiration')
  checkBoolean(options.requireKid, 'requireKid')

  if (
    currentDate !== undefined &&
    !(
      typeof currentDate?.getTime === 'function' &&
      Number.isFinite(currentDate.getTime())
    )
  ) {
    throw new Error('The "currentDate" verify option must be a valid Date')
  }

  const { maxLength } = options
  if (
    maxLength !== undefined &&
    !(Number.isSafeInteger(maxLength) && maxLength > 0)
  ) {
    throw new Error('The "maxLength" verify option must be a positive integer')
  }

  checkStrings(options.algorithms, 'algorithms')
  checkStrings(options.crit, 'crit')
  checkStrings(options.requiredClaims, 'requiredClaims')
  if (
    options.issuer !== undefined &&
    typeof options.issuer !== 'string' &&
    !isStringArray(options.issuer)
  ) {
    throw new Error('The "issuer" verify option must be a string or strings')
  }
  if (options.subject !== undefined && typeof options.subject !== 'string') {
    throw new Error('The "subject" verify option must be a string')
  }
}

/**
 * Checks the options, then parses the token and applies the header policy:
 * every check that runs before key selection and signature verification.
 *
 * @param embedded - The key is the header's "jwk" (DPoP), which must then be
 * present; it is rejected otherwise.
 * @throws {Error} if an option is invalid (see {@link checkVerifyOptions})
 * @throws {JwtVerifyError} if the token is malformed or its header rejected
 */
export function parseJwtForVerification(
  token: string,
  options: VerifyOptions<string>,
  embedded = false,
): ParsedCompactJws {
  checkVerifyOptions(options)
  const jws = parseCompactJws(token, { maxLength: options.maxLength })
  validateJwtHeader(jws.header, options, embedded)
  return jws
}

/**
 * Decodes the payload of a token whose signature verified, and validates its
 * claims.
 *
 * @throws {Error} if an option is invalid (see {@link checkVerifyOptions})
 * @throws {JwtVerifyError} if the payload is malformed or a claim is rejected
 */
export function verifyJwtPayload<C extends string = never>(
  jws: ParsedCompactJws,
  options: VerifyOptions<C>,
): VerifyResult<C> {
  return validateJwtClaims(jws.header, decodeJwsPayload(jws), options)
}

/**
 * The header policy (RFC 8725 §3), on a header whose syntax
 * {@link parseCompactJws} checked. The key's own algorithms are checked when
 * the key verifies.
 *
 * @throws {JwtVerifyError} if the header is rejected
 */
export function validateJwtHeader(
  header: JwsHeader,
  options: Pick<VerifyOptions<string>, 'algorithms' | 'crit' | 'requireKid'>,
  embedded = false,
): void {
  // jose order: "crit" first, then "alg"
  if (header.crit !== undefined) {
    for (const name of header.crit) {
      if (!options.crit?.includes(name)) {
        throw new JwsUnsupportedError(
          'Extension Header Parameter is not recognized',
        )
      }
      if (!hasOwn(header, name) || header[name] === undefined) {
        throw new JwsInvalidError('Extension Header Parameter is missing')
      }
    }
  }
  if (header.b64 !== undefined) {
    // RFC 7797: an unencoded payload is not a JWT
    if (!options.crit?.includes('b64') || !header.crit?.includes('b64')) {
      throw new JwsUnsupportedError(
        'The "b64" (base64url-encode payload) Header Parameter is not supported',
      )
    }
    if (header.b64 !== true) {
      throw new JwsInvalidError('JWTs MUST NOT use unencoded payload')
    }
  }

  const { alg } = header
  if (options.algorithms && !options.algorithms.includes(alg as JwsAlgorithm)) {
    throw new JwsAlgorithmNotAllowedError()
  }
  // Rejects "none", whatever the options say
  if (!isJwsAlgorithm(alg)) {
    throw new JwsUnsupportedError('Unsupported "alg" (Algorithm) value')
  }

  if (header.jku !== undefined || header.x5u !== undefined) {
    throw new JwsInvalidError(
      'The "jku" and "x5u" Header Parameters are not allowed',
    )
  }
  if (embedded) {
    if (header.jwk === undefined) {
      throw new JwsInvalidError(
        'JWS "jwk" (JSON Web Key) Header Parameter missing',
      )
    }
  } else if (header.jwk !== undefined) {
    throw new JwsInvalidError(
      'The "jwk" (JSON Web Key) Header Parameter is not allowed',
    )
  }
  // RFC 8725 §3.3: no nested JWTs
  if (header.cty !== undefined && normalizeTyp(header.cty) === JWT_TYP) {
    throw new JwsInvalidError('Nested JWTs are not supported')
  }

  if (options.requireKid && header.kid === undefined) {
    throw new JwsInvalidError('JWS "kid" (Key ID) Header Parameter missing')
  }
}

/**
 * Validates the claims of a JWT whose signature verified, in jose's order, so
 * that a token with several faults reports the claim jose reports.
 *
 * @throws {Error} if an option is invalid (see {@link checkVerifyOptions})
 * @throws {JwtVerifyError} if a claim is rejected
 */
export function validateJwtClaims<C extends string = never>(
  header: JwsHeader,
  payload: JwtClaimsSet,
  options: VerifyOptions<C>,
): VerifyResult<C> {
  checkVerifyOptions(options)

  const {
    typ,
    audience,
    issuer,
    subject,
    requiredClaims = [],
    maxTokenAge,
    maxLifetime,
    ignoreExpiration = false,
    clockTolerance: tolerance = 0,
  } = options

  if (!matchesTyp(header.typ, typ)) {
    throw new JwtClaimError(
      'unexpected "typ" JWT header value',
      'typ',
      'check_failed',
    )
  }

  // Presence, in jose's order (the implicit claims, then `requiredClaims` in
  // reverse), with the claims jose never requires ("exp", and "iat" for
  // `maxLifetime` alone) checked last, so that a token missing several claims
  // reports the one jose reports. Only a claim listed in `requiredClaims` is
  // missing when `null`: a registered claim set to `null` is reported as
  // invalid.
  const presence: string[] = []
  if (maxTokenAge === undefined || maxLifetime !== undefined) {
    presence.push('exp')
  }
  if (maxTokenAge === undefined && maxLifetime !== undefined) {
    presence.push('iat')
  }
  presence.push(...requiredClaims)
  if (maxTokenAge !== undefined) presence.push('iat')
  if (audience !== null) presence.push('aud')
  if (subject !== undefined) presence.push('sub')
  if (issuer !== undefined) presence.push('iss')
  for (const claim of new Set(presence.reverse())) {
    if (
      !hasOwn(payload, claim) ||
      (payload[claim] === null && requiredClaims.includes(claim as C))
    ) {
      throw new JwtClaimError(
        `missing required "${claim}" claim`,
        claim,
        'missing',
      )
    }
  }

  if (hasOwn(payload, 'iss')) {
    if (typeof payload.iss !== 'string') invalidClaim('iss', 'a string')
    if (
      issuer !== undefined &&
      !(isArray(issuer) ? issuer.includes(payload.iss) : payload.iss === issuer)
    ) {
      unexpectedClaim('iss')
    }
  }

  if (hasOwn(payload, 'sub')) {
    if (typeof payload.sub !== 'string') invalidClaim('sub', 'a string')
    if (subject !== undefined && payload.sub !== subject) {
      unexpectedClaim('sub')
    }
  }

  if (hasOwn(payload, 'aud')) {
    const { aud } = payload
    if (
      typeof aud !== 'string' &&
      !(isArray(aud) && aud.length > 0 && aud.every(isString))
    ) {
      invalidClaim('aud', 'a string or a non-empty array of strings')
    }
    if (!matchesAudience(aud, audience)) unexpectedClaim('aud')
  }

  if (hasOwn(payload, 'jti')) {
    const { jti } = payload
    if (typeof jti !== 'string' || jti.length === 0 || jti.length > 256) {
      invalidClaim('jti', 'a string of 1 to 256 characters')
    }
  }

  // The time is read once, after the signature verified
  const t = (options.currentDate?.getTime() ?? Date.now()) / 1000
  const now = Math.floor(t)

  // jose order: "iat" and "nbf" types, "nbf", "exp" type, "exp", then "iat"
  const iat = numericDateClaim(payload, 'iat')
  const nbf = numericDateClaim(payload, 'nbf')

  if (nbf !== undefined && nbf > t + tolerance) {
    throw new JwtClaimError(
      '"nbf" claim timestamp check failed',
      'nbf',
      'check_failed',
    )
  }

  const exp = numericDateClaim(payload, 'exp')

  if (
    exp !== undefined &&
    !ignoreExpiration &&
    Math.floor(exp) <= now - tolerance
  ) {
    throw new JwtExpiredError(
      '"exp" claim timestamp check failed',
      'exp',
      'check_failed',
    )
  }

  if (iat !== undefined) {
    if (
      maxTokenAge !== undefined &&
      now - Math.floor(iat) - tolerance > maxTokenAge
    ) {
      throw new JwtExpiredError(
        '"iat" claim timestamp check failed (too far in the past)',
        'iat',
        'check_failed',
      )
    }

    const leeway =
      maxTokenAge !== undefined || maxLifetime !== undefined
        ? tolerance
        : Math.max(tolerance, 60)
    if (iat > t + leeway) {
      throw new JwtClaimError(
        '"iat" claim timestamp check failed (it should be in the past)',
        'iat',
        'check_failed',
      )
    }
  }

  // Both are present (see presence above)
  if (maxLifetime !== undefined && exp! - iat! > maxLifetime) {
    throw new JwtClaimError(
      '"exp" claim timestamp check failed (lifetime too long)',
      'exp',
      'check_failed',
    )
  }

  // After the "exp" check, so that an expired token reports JwtExpiredError,
  // and skipped under `ignoreExpiration`, so that such a token can be revoked.
  if (exp !== undefined && !ignoreExpiration) {
    if (iat !== undefined && iat > exp) {
      throw new JwtClaimError(
        '"iat" claim must not be after "exp"',
        'iat',
        'check_failed',
      )
    }
    if (nbf !== undefined && nbf > exp) {
      throw new JwtClaimError(
        '"nbf" claim must not be after "exp"',
        'nbf',
        'check_failed',
      )
    }
  }

  let acceptableUntil = Infinity
  if (exp !== undefined && !ignoreExpiration) {
    acceptableUntil = Math.floor(exp) + tolerance
  }
  if (maxTokenAge !== undefined) {
    // iat is present (see presence above). "+ 1": the token is still accepted
    // during second floor(iat) + maxTokenAge + tolerance.
    acceptableUntil = Math.min(
      acceptableUntil,
      Math.floor(iat!) + maxTokenAge + tolerance + 1,
    )
  }

  return {
    protectedHeader: header,
    payload: payload as RequiredKey<JwtClaimsSet, C>,
    acceptableUntil,
  }
}

const JWT_TYP = 'application/jwt'

function normalizeTyp(value: string): string {
  const lower = value.toLowerCase()
  return lower.includes('/') ? lower : `application/${lower}`
}

function matchesTyp(typ: string | undefined, check: JwtTypCheck): boolean {
  const actual = typ === undefined ? undefined : normalizeTyp(typ)
  const matches = (expected: string | null) =>
    expected === null
      ? actual === undefined || actual === JWT_TYP
      : actual === normalizeTyp(expected)
  return isArray(check) ? check.some(matches) : matches(check)
}

function matchesAudience(
  aud: string | readonly string[],
  check: JwtAudienceCheck,
): boolean {
  if (check === null) return true
  const values = typeof aud === 'string' ? [aud] : aud
  if (typeof check === 'string') return values.includes(check)
  if (typeof check === 'function') return values.some((v) => check(v) === true)
  if (isArray(check)) return values.some((v) => check.includes(v))
  return values.length === 1 && values[0] === check.sole
}

function numericDateClaim(
  payload: JwtClaimsSet,
  claim: 'iat' | 'nbf' | 'exp',
): number | undefined {
  if (!hasOwn(payload, claim)) return undefined
  const value = payload[claim]
  if (!isNumericDate(value)) {
    throw new JwtClaimError(
      `"${claim}" claim must be a number from 0 to 253402300799`,
      claim,
      'invalid',
    )
  }
  return value
}

function invalidClaim(claim: string, what: string): never {
  throw new JwtClaimError(`"${claim}" claim must be ${what}`, claim, 'invalid')
}

function unexpectedClaim(claim: string): never {
  throw new JwtClaimError(
    `unexpected "${claim}" claim value`,
    claim,
    'check_failed',
  )
}

function checkSeconds(value: number | undefined, name: string): void {
  if (value !== undefined && !(Number.isSafeInteger(value) && value >= 0)) {
    throw new Error(
      `The "${name}" verify option must be a whole number of seconds`,
    )
  }
}

function checkBoolean(value: unknown, name: string): void {
  if (value !== undefined && typeof value !== 'boolean') {
    throw new Error(`The "${name}" verify option must be a boolean`)
  }
}

function checkStrings(value: unknown, name: string): void {
  if (value !== undefined && !isStringArray(value)) {
    throw new Error(`The "${name}" verify option must be an array of strings`)
  }
}

function isTypValue(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

function isAudienceCheck(value: unknown): value is JwtAudienceCheck {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'function' ||
    isStringArray(value) ||
    (typeof value === 'object' &&
      typeof (value as { sole?: unknown }).sole === 'string')
  )
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function isStringArray(value: unknown): value is readonly string[] {
  return isArray(value) && value.every(isString)
}

const isArray = Array.isArray as (value: unknown) => value is readonly unknown[]

function hasOwn(object: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key)
}
