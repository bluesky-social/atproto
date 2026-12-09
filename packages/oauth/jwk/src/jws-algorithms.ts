import { base64urlByteLength } from './base64url.js'
import { JwkError } from './errors.js'
import type { Jwk } from './jwk.js'

/**
 * Every JWS algorithm this library knows, in registry order. A platform may
 * support only some of them.
 */
export const JWS_ALGORITHMS = Object.freeze([
  'HS256',
  'HS384',
  'HS512',
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
  'ES256',
  'ES384',
  'ES512',
  'ES256K',
  'Ed25519',
  'EdDSA',
  'ML-DSA-44',
  'ML-DSA-65',
  'ML-DSA-87',
] as const)

export type JwsAlgorithm = (typeof JWS_ALGORITHMS)[number]
export type JwsHashAlgorithm = 'sha256' | 'sha384' | 'sha512'
export type JwsAlgorithmFamily =
  'hmac' | 'rsa-pkcs1' | 'rsa-pss' | 'ecdsa' | 'eddsa' | 'ml-dsa'

export interface JwsAlgorithmInfo {
  readonly kty: 'oct' | 'RSA' | 'EC' | 'OKP' | 'AKP'
  readonly crv?: 'P-256' | 'P-384' | 'P-521' | 'secp256k1' | 'Ed25519'
  readonly family: JwsAlgorithmFamily
  /** HMAC, RSA (PSS salt length = hash length) and ECDSA */
  readonly hash?: JwsHashAlgorithm
  /** In bytes. Every algorithm but RSA, whose signature is as long as the modulus. */
  readonly signatureLength?: number
  /** In bytes (RFC 7518 §3.2). HMAC only. */
  readonly minSecretLength?: number
  /** In bytes, of the AKP "pub" member. ML-DSA only. */
  readonly publicKeyLength?: number
  /**
   * Whether the algorithm fits tokens carried in an HTTP header or a URL, which
   * share one request-head budget: its signatures are at most 512 bytes long.
   * Only ML-DSA is not.
   */
  readonly short: boolean
}

function info(value: JwsAlgorithmInfo): JwsAlgorithmInfo {
  return Object.freeze(value)
}

/**
 * @see {@link https://datatracker.ietf.org/doc/html/rfc7518#section-3 RFC 7518 §3}
 * @see {@link https://datatracker.ietf.org/doc/html/rfc8812 RFC 8812} (ES256K)
 * @see {@link https://datatracker.ietf.org/doc/html/rfc9864 RFC 9864} (Ed25519)
 * @see {@link https://www.rfc-editor.org/rfc/rfc9964 RFC 9964} (ML-DSA)
 */
export const JWS_ALGORITHM_INFO: {
  readonly [A in JwsAlgorithm]: JwsAlgorithmInfo
} = Object.freeze({
  HS256: info({
    kty: 'oct',
    family: 'hmac',
    hash: 'sha256',
    signatureLength: 32,
    minSecretLength: 32,
    short: true,
  }),
  HS384: info({
    kty: 'oct',
    family: 'hmac',
    hash: 'sha384',
    signatureLength: 48,
    minSecretLength: 48,
    short: true,
  }),
  HS512: info({
    kty: 'oct',
    family: 'hmac',
    hash: 'sha512',
    signatureLength: 64,
    minSecretLength: 64,
    short: true,
  }),
  RS256: info({ kty: 'RSA', family: 'rsa-pkcs1', hash: 'sha256', short: true }),
  RS384: info({ kty: 'RSA', family: 'rsa-pkcs1', hash: 'sha384', short: true }),
  RS512: info({ kty: 'RSA', family: 'rsa-pkcs1', hash: 'sha512', short: true }),
  PS256: info({ kty: 'RSA', family: 'rsa-pss', hash: 'sha256', short: true }),
  PS384: info({ kty: 'RSA', family: 'rsa-pss', hash: 'sha384', short: true }),
  PS512: info({ kty: 'RSA', family: 'rsa-pss', hash: 'sha512', short: true }),
  ES256: info({
    kty: 'EC',
    crv: 'P-256',
    family: 'ecdsa',
    hash: 'sha256',
    signatureLength: 64,
    short: true,
  }),
  ES384: info({
    kty: 'EC',
    crv: 'P-384',
    family: 'ecdsa',
    hash: 'sha384',
    signatureLength: 96,
    short: true,
  }),
  ES512: info({
    kty: 'EC',
    crv: 'P-521',
    family: 'ecdsa',
    hash: 'sha512',
    signatureLength: 132,
    short: true,
  }),
  ES256K: info({
    kty: 'EC',
    crv: 'secp256k1',
    family: 'ecdsa',
    hash: 'sha256',
    signatureLength: 64,
    short: true,
  }),
  Ed25519: info({
    kty: 'OKP',
    crv: 'Ed25519',
    family: 'eddsa',
    signatureLength: 64,
    short: true,
  }),
  // RFC 9864 deprecates "EdDSA" for "Ed25519". This library never uses it with
  // Ed448.
  EdDSA: info({
    kty: 'OKP',
    crv: 'Ed25519',
    family: 'eddsa',
    signatureLength: 64,
    short: true,
  }),
  'ML-DSA-44': info({
    kty: 'AKP',
    family: 'ml-dsa',
    signatureLength: 2420,
    publicKeyLength: 1312,
    short: false,
  }),
  'ML-DSA-65': info({
    kty: 'AKP',
    family: 'ml-dsa',
    signatureLength: 3309,
    publicKeyLength: 1952,
    short: false,
  }),
  'ML-DSA-87': info({
    kty: 'AKP',
    family: 'ml-dsa',
    signatureLength: 4627,
    publicKeyLength: 2592,
    short: false,
  }),
})

const JWS_ALGORITHM_SET: ReadonlySet<string> = new Set(JWS_ALGORITHMS)

export function isJwsAlgorithm(value: unknown): value is JwsAlgorithm {
  return typeof value === 'string' && JWS_ALGORITHM_SET.has(value)
}

export function isSymmetricJwsAlgorithm(
  alg: string,
): alg is 'HS256' | 'HS384' | 'HS512' {
  return alg === 'HS256' || alg === 'HS384' || alg === 'HS512'
}

const HMAC_ALGORITHMS = Object.freeze(['HS256', 'HS384', 'HS512'] as const)
// HMAC algorithms in registry order, whose minimum secret lengths increase
const HMAC_BY_COUNT: readonly (readonly JwsAlgorithm[])[] = Object.freeze(
  [0, 1, 2, 3].map((count) => Object.freeze(HMAC_ALGORITHMS.slice(0, count))),
)
const RSA_ALGORITHMS: readonly JwsAlgorithm[] = Object.freeze([
  'PS256',
  'PS384',
  'PS512',
  'RS256',
  'RS384',
  'RS512',
])
const ED25519_ALGORITHMS: readonly JwsAlgorithm[] = Object.freeze([
  'Ed25519',
  'EdDSA',
])
const SINGLE_ALGORITHM = Object.freeze(
  Object.fromEntries(
    JWS_ALGORITHMS.map((alg) => [alg, Object.freeze([alg])]),
  ) as { readonly [A in JwsAlgorithm]: readonly [A] },
)

/**
 * The JWS algorithms a JWK may be used with (RFC 7517 §4.4): its "alg" alone,
 * if it has one, or every algorithm of its key type and curve. An alg-less
 * Ed25519 key may be used under both of its identifiers (RFC 9864), and an
 * alg-less oct key with every HMAC algorithm whose minimum secret length (RFC
 * 7518 §3.2) it meets.
 *
 * @throws {JwkError} if the key is not for signatures (`use`, `key_ops`), its
 * "alg" is not consistent with its "kty" and "crv", or no algorithm fits it
 */
export function jwsAlgorithmsForJwk(jwk: Jwk): readonly JwsAlgorithm[] {
  // RFC 7517 §4.2 and §4.3. Private operations count, as "key_ops" describes
  // the key it is part of (e.g. "sign" for a private key).
  if (jwk.use != null && jwk.use !== 'sig') {
    throw new JwkError('Key is not meant for signatures ("use")')
  }
  if (
    jwk.key_ops != null &&
    !jwk.key_ops.includes('sign') &&
    !jwk.key_ops.includes('verify')
  ) {
    throw new JwkError('Key is not meant for signatures ("key_ops")')
  }

  const crv = 'crv' in jwk ? jwk.crv : undefined

  // RFC 9964 §4: the key type does not imply one algorithm
  if (jwk.kty === 'AKP' && jwk.alg == null) {
    throw new JwkError('"alg" (Algorithm) is required for AKP keys')
  }

  if (jwk.alg != null) {
    if (!isJwsAlgorithm(jwk.alg)) {
      throw new JwkError('Unsupported "alg" (Algorithm) parameter')
    }
    const algInfo = JWS_ALGORITHM_INFO[jwk.alg]
    if (algInfo.kty !== jwk.kty || algInfo.crv !== crv) {
      throw new JwkError('"alg" is inconsistent with the key type')
    }
    return SINGLE_ALGORITHM[jwk.alg]
  }

  switch (jwk.kty) {
    case 'EC':
      switch (crv) {
        case 'P-256':
          return SINGLE_ALGORITHM.ES256
        case 'P-384':
          return SINGLE_ALGORITHM.ES384
        case 'P-521':
          return SINGLE_ALGORITHM.ES512
        case 'secp256k1':
          return SINGLE_ALGORITHM.ES256K
        default:
          throw new JwkError('Unsupported "crv" (Curve) parameter')
      }
    case 'OKP': {
      if (crv !== 'Ed25519') {
        throw new JwkError('Unsupported "crv" (Curve) parameter')
      }
      return ED25519_ALGORITHMS
    }
    case 'RSA':
      return RSA_ALGORITHMS
    case 'oct': {
      const length =
        typeof jwk.k === 'string' ? base64urlByteLength(jwk.k) : null
      if (length === null) throw new JwkError('Invalid "k" (Key Value)')
      const count = HMAC_ALGORITHMS.filter(
        (alg) => JWS_ALGORITHM_INFO[alg].minSecretLength! <= length,
      ).length
      if (count === 0) {
        throw new JwkError('Secret too short for any HMAC algorithm')
      }
      return HMAC_BY_COUNT[count]
    }
    default:
      throw new JwkError('Unsupported "kty" (Key Type) parameter')
  }
}
