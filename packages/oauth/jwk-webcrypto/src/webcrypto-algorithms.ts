import {
  JWS_ALGORITHMS,
  JWS_ALGORITHM_INFO,
  type JwsAlgorithm,
} from '@atproto/jwk'

/**
 * A WebCrypto algorithm (identifier and parameters). Declared here rather than
 * taken from lib.dom, which lacks the ML-DSA algorithms.
 */
export type WebcryptoAlgorithmParams = Readonly<{
  name: string
  [param: string]: unknown
}>

export type WebcryptoAlgorithm = Readonly<{
  /** For importKey and generateKey */
  key: WebcryptoAlgorithmParams
  /** For sign and verify */
  sign: WebcryptoAlgorithmParams
}>

const ecdsa = (namedCurve: string, hash: string): WebcryptoAlgorithm =>
  Object.freeze({
    key: Object.freeze({ name: 'ECDSA', namedCurve }),
    sign: Object.freeze({ name: 'ECDSA', hash }),
  })

const rsa = (
  name: 'RSASSA-PKCS1-v1_5' | 'RSA-PSS',
  hash: string,
  saltLength?: number,
): WebcryptoAlgorithm =>
  Object.freeze({
    key: Object.freeze({ name, hash }),
    sign: Object.freeze(
      saltLength === undefined ? { name } : { name, saltLength },
    ),
  })

const hmac = (hash: string): WebcryptoAlgorithm =>
  Object.freeze({
    key: Object.freeze({ name: 'HMAC', hash }),
    sign: Object.freeze({ name: 'HMAC' }),
  })

const named = (name: string): WebcryptoAlgorithm =>
  Object.freeze({
    key: Object.freeze({ name }),
    sign: Object.freeze({ name }),
  })

/**
 * The WebCrypto algorithm of each JWS algorithm. ES256K has none: WebCrypto
 * does not define secp256k1, and no runtime is asked about it.
 */
export const WEBCRYPTO_ALGORITHMS: {
  readonly [A in JwsAlgorithm]?: WebcryptoAlgorithm
} = Object.freeze({
  HS256: hmac('SHA-256'),
  HS384: hmac('SHA-384'),
  HS512: hmac('SHA-512'),
  RS256: rsa('RSASSA-PKCS1-v1_5', 'SHA-256'),
  RS384: rsa('RSASSA-PKCS1-v1_5', 'SHA-384'),
  RS512: rsa('RSASSA-PKCS1-v1_5', 'SHA-512'),
  // The salt is as long as the hash (RFC 7518 §3.5)
  PS256: rsa('RSA-PSS', 'SHA-256', 32),
  PS384: rsa('RSA-PSS', 'SHA-384', 48),
  PS512: rsa('RSA-PSS', 'SHA-512', 64),
  ES256: ecdsa('P-256', 'SHA-256'),
  ES384: ecdsa('P-384', 'SHA-384'),
  ES512: ecdsa('P-521', 'SHA-512'),
  Ed25519: named('Ed25519'),
  EdDSA: named('Ed25519'),
  // @NOTE Never with a "context": RFC 9964 §5 signs with the empty one
  'ML-DSA-44': named('ML-DSA-44'),
  'ML-DSA-65': named('ML-DSA-65'),
  'ML-DSA-87': named('ML-DSA-87'),
})

/**
 * The parameters to generate a key for `alg`: 2048-bit RSA keys with e =
 * 65537, and HMAC secrets as long as the hash (RFC 7518 §3.2).
 */
export function generateKeyParams(
  alg: JwsAlgorithm,
): WebcryptoAlgorithmParams | undefined {
  const params = WEBCRYPTO_ALGORITHMS[alg]
  if (!params) return undefined
  switch (params.key.name) {
    case 'RSASSA-PKCS1-v1_5':
    case 'RSA-PSS':
      return {
        ...params.key,
        modulusLength: 2048,
        publicExponent: new Uint8Array([0x01, 0x00, 0x01]),
      }
    case 'HMAC':
      // In bits: the HMAC output (signature) length is the hash's
      return {
        ...params.key,
        length: JWS_ALGORITHM_INFO[alg].signatureLength! * 8,
      }
    default:
      return params.key
  }
}

/**
 * The JWS algorithm of a CryptoKey, from its `algorithm` (e.g. a key loaded
 * from IndexedDB): the first one, in registry order, that uses the same
 * WebCrypto key algorithm ("Ed25519" for Ed25519 keys).
 */
export function jwsAlgorithmForKeyAlgorithm(
  algorithm: unknown,
): JwsAlgorithm | undefined {
  if (algorithm === null || typeof algorithm !== 'object') return undefined

  const { name, namedCurve, hash } = algorithm as Record<string, unknown>
  const hashName =
    hash !== null && typeof hash === 'object'
      ? (hash as Record<string, unknown>).name
      : hash

  return JWS_ALGORITHMS.find((alg) => {
    const params = WEBCRYPTO_ALGORITHMS[alg]
    return (
      params !== undefined &&
      params.key.name === name &&
      params.key.namedCurve === namedCurve &&
      params.key.hash === hashName
    )
  })
}
