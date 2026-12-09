import {
  JoseError,
  JwkError,
  JwkUnsupportedError,
  JwsAlgorithmNotAllowedError,
  JwsInvalidError,
  JwsNoMatchingKeyError,
  JwsSignatureError,
  JwsUnsupportedError,
  JwtVerifyError,
} from './errors.js'
import { computeJwkThumbprint } from './jkt.js'
import type { JwkPlatform } from './jwk-platform.js'
import { type PublicJwk, publicJwkSchema } from './jwk.js'
import type { Jwks } from './jwks.js'
import {
  JWS_ALGORITHM_INFO,
  type JwsAlgorithm,
  isSymmetricJwsAlgorithm,
  jwsAlgorithmsForJwk,
} from './jws-algorithms.js'
import type { JwsKey } from './jws-key.js'
import type { ParsedCompactJws } from './jws.js'
import {
  type JwtAudienceCheck,
  type VerifyOptions,
  type VerifyResult,
  parseJwtForVerification,
  verifyJwtPayload,
} from './jwt-verify.js'

// @NOTE Both verifiers handle keys the peer controls. Every step that reads the
// peer's key (schema and policy checks, import, verify) runs inside a boundary
// that turns a JwkError into a JwtVerifyError: the token is at fault, as far as
// a verifier can tell. The digest runs outside it: its input is canonical bytes
// no key can make it reject, so its failure is a platform fault.

export type EmbeddedJwkVerifyOptions<C extends string = never> = Omit<
  VerifyOptions<C>,
  'algorithms' | 'audience' | 'requireKid'
> & {
  /** Required. Symmetric algorithms are rejected. */
  algorithms: readonly JwsAlgorithm[]
  /** Defaults to `null` (no "aud" check) */
  audience?: JwtAudienceCheck
  platform: JwkPlatform
}

/**
 * Verifies a JWT signed by the public key in its own "jwk" header (DPoP, RFC
 * 9449). The key must be public, for signatures, valid for the header's "alg"
 * (its own "alg", if any, must be the same), and of a canonical encoding.
 *
 * @returns the verified token, its key and its key's SHA-256 thumbprint (RFC
 * 7638)
 * @throws {Error} if an option is invalid
 * @throws {JwtVerifyError} if the token, or its key, is invalid
 * @throws {JwkError} if the platform fails to digest the key
 */
export async function verifyJwtWithEmbeddedJwk<C extends string = never>(
  token: string,
  options: EmbeddedJwkVerifyOptions<C>,
): Promise<VerifyResult<C> & { jwk: PublicJwk; jkt: string }> {
  checkUntrustedOptions(options)

  const { platform, audience = null, ...rest } = options
  const verifyOptions: VerifyOptions<C> = {
    ...rest,
    audience,
    requireKid: false,
  }

  const jws = parseJwtForVerification(token, verifyOptions, true)
  const alg = jws.header.alg as JwsAlgorithm

  const jwk = await withPeerKey(async () => {
    const jwk = parseUntrustedJwk(jws.header.jwk)
    if (!jwsAlgorithmsForJwk(jwk).includes(alg)) {
      throw new JwsAlgorithmNotAllowedError(
        '"alg" (Algorithm) Header Parameter value not allowed by the key',
      )
    }

    const key = await platform.importPublicJwk(jwk, { alg })
    if ((await key.verifyJws(jws)) !== true) throw new JwsSignatureError()

    return jwk
  })

  const result = verifyJwtPayload(jws, verifyOptions)

  const jkt = await computeJwkThumbprint(
    jwk,
    (hash, data) => platform.digest(hash, data),
    'sha256',
  )

  return { ...result, jwk, jkt }
}

export type JwksVerifyOptions<C extends string = never> = Omit<
  VerifyOptions<C>,
  'algorithms'
> & {
  /** Required. Symmetric algorithms are rejected. */
  algorithms: readonly JwsAlgorithm[]
  platform: JwkPlatform
  /**
   * The JWK Set entries, at most, that are validated and imported for one
   * token. Defaults to 4.
   */
  maxCandidates?: number
}

/**
 * Verifies a JWT signed by a key of an untrusted JWK Set (e.g. a client's
 * "jwks"). Candidates are picked on the JSON, in JWK Set order: their "kid"
 * (if the token has one), "kty", "crv", "alg", "use" and "key_ops" must fit
 * the token, and other entries are ignored (RFC 7517 §5). Only the first
 * `maxCandidates` candidates are validated (as an embedded key is), imported
 * and tried, whatever the size of the set.
 *
 * @throws {Error} if an option is invalid
 * @throws {JwtVerifyError} if the token is invalid, or no key verifies it
 */
export async function verifyJwtWithJwks<C extends string = never>(
  token: string,
  jwks: Jwks,
  options: JwksVerifyOptions<C>,
): Promise<VerifyResult<C> & { key: JwsKey; jwk: PublicJwk }> {
  checkUntrustedOptions(options)

  const {
    platform,
    maxCandidates = DEFAULT_MAX_CANDIDATES,
    ...verifyOptions
  } = options
  if (!Number.isSafeInteger(maxCandidates) || maxCandidates < 1) {
    throw new Error(
      'The "maxCandidates" verify option must be a positive integer',
    )
  }

  const jws = parseJwtForVerification(token, verifyOptions)
  const alg = jws.header.alg as JwsAlgorithm

  // Why each candidate that could not be tried was dropped
  const errors: unknown[] = []
  let tried = 0

  for (const entry of selectCandidates(jws, jwks)) {
    if (tried + errors.length >= maxCandidates) break

    let jwk: PublicJwk
    let key: JwsKey
    try {
      jwk = parseUntrustedJwk(entry)
      if (!jwsAlgorithmsForJwk(jwk).includes(alg)) {
        throw new JwsAlgorithmNotAllowedError(
          '"alg" (Algorithm) Header Parameter value not allowed by the key',
        )
      }
      key = await platform.importPublicJwk(jwk, { alg })
    } catch (err) {
      errors.push(err)
      continue
    }

    tried++
    if ((await withPeerKey(() => key.verifyJws(jws))) === true) {
      return { ...verifyJwtPayload(jws, verifyOptions), key, jwk }
    }
  }

  if (tried === 0 && errors.length === 0) throw new JwsNoMatchingKeyError()

  const errorOptions =
    errors.length === 0
      ? undefined
      : {
          cause:
            errors.length === 1
              ? errors[0]
              : new AggregateError(errors, 'Unusable JWKs'),
        }

  // Some candidates were tried: none verified
  if (tried > 0) throw new JwsSignatureError(undefined, errorOptions)

  throw errors.every((err) => err instanceof JwkUnsupportedError)
    ? new JwsUnsupportedError('Unsupported JWK', errorOptions)
    : new JwsInvalidError('Invalid JWK', errorOptions)
}

const DEFAULT_MAX_CANDIDATES = 4

/**
 * The entries of a JWK Set that may have signed a token, in JWK Set order,
 * picked on the JSON alone: validating every entry (several µs each) would let
 * a large JWK Set cost as much as importing it. The JWK Set is untrusted,
 * whatever its static type.
 */
function* selectCandidates(
  jws: ParsedCompactJws,
  jwks: Jwks,
): Generator<object, void, undefined> {
  const keys: unknown = (jwks as { keys?: unknown } | null)?.keys
  if (!Array.isArray(keys)) return

  const { kid } = jws.header
  const alg = jws.header.alg as JwsAlgorithm
  const { kty, crv } = JWS_ALGORITHM_INFO[alg]

  for (const entry of keys as unknown[]) {
    if (entry === null || typeof entry !== 'object') continue
    const candidate = entry as Record<string, unknown>
    if (kid !== undefined && candidate.kid !== kid) continue
    if (candidate.kty !== kty) continue
    if (crv !== undefined && candidate.crv !== crv) continue
    if (candidate.alg !== undefined && candidate.alg !== alg) continue
    if (candidate.use !== undefined && candidate.use !== 'sig') continue
    if (
      candidate.key_ops !== undefined &&
      !(
        Array.isArray(candidate.key_ops) && candidate.key_ops.includes('verify')
      )
    ) {
      continue
    }

    yield entry
  }
}

/**
 * The checks an untrusted public key must pass before import: no private
 * member of any key type, canonical encoding (see {@link publicJwkSchema}),
 * and meant for verifying signatures.
 *
 * @throws {JwkError} if the key is invalid
 */
function parseUntrustedJwk(value: unknown): PublicJwk {
  const result = publicJwkSchema.safeParse(value)
  if (!result.success) {
    throw new JwkError('Invalid JWK', { cause: result.error })
  }

  const jwk = result.data
  if (jwk.use !== undefined && jwk.use !== 'sig') {
    throw new JwkError('JWK "use" (Public Key Use) must be "sig"')
  }
  if (jwk.key_ops !== undefined && !jwk.key_ops.includes('verify')) {
    throw new JwkError('JWK "key_ops" (Key Operations) must allow "verify"')
  }
  return jwk
}

/**
 * Runs steps that read a peer's key: a {@link JwkError} becomes a
 * {@link JwtVerifyError}, with the original as `cause`.
 */
async function withPeerKey<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof JwtVerifyError) throw err
    if (err instanceof JwkUnsupportedError) {
      throw new JwsUnsupportedError('Unsupported JWK', { cause: err })
    }
    // @NOTE A platform that lets a non-JoseError through is treated as if it
    // had wrapped it: on a peer key, it cannot be told from a bad key.
    if (err instanceof JwkError || !(err instanceof JoseError)) {
      throw new JwsInvalidError('Invalid JWK', { cause: err })
    }
    throw err
  }
}

/**
 * @throws {Error} if the options are not those of an untrusted-key verifier
 */
function checkUntrustedOptions(options: {
  algorithms: readonly string[]
  platform: JwkPlatform
}): void {
  if (options === null || typeof options !== 'object') {
    throw new Error('JWT verify options are required')
  }

  const { algorithms, platform } = options
  if (!Array.isArray(algorithms) || algorithms.length === 0) {
    throw new Error('The "algorithms" verify option is required')
  }
  if (algorithms.some((alg) => isSymmetricJwsAlgorithm(alg))) {
    throw new Error('Symmetric algorithms cannot be used with untrusted keys')
  }

  if (
    platform === null ||
    typeof platform !== 'object' ||
    typeof platform.importPublicJwk !== 'function' ||
    typeof platform.digest !== 'function'
  ) {
    throw new Error('The "platform" verify option is required')
  }
}
