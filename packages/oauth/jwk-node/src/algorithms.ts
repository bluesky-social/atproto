import { constants } from 'node:crypto'
import type { JwsAlgorithm, JwsHashAlgorithm } from '@atproto/jwk'

/**
 * "sync" runs node:crypto on the event loop; "pool" uses its callback form,
 * which runs on the libuv threadpool. An operation runs synchronously only if
 * it costs at most ~30 µs on every measured platform.
 */
export type CryptoMode = 'sync' | 'pool'

export type AlgorithmEntry = Readonly<{
  /** `KeyObject#asymmetricKeyType`, or "secret" for HMAC */
  keyType:
    | 'secret'
    | 'rsa'
    | 'ec'
    | 'ed25519'
    | 'ml-dsa-44'
    | 'ml-dsa-65'
    | 'ml-dsa-87'
  /** OpenSSL name of the curve (`KeyObject#asymmetricKeyDetails`) */
  namedCurve?: 'prime256v1' | 'secp384r1' | 'secp521r1' | 'secp256k1'
  /** `null` when the key type determines it (EdDSA, ML-DSA) */
  hash: JwsHashAlgorithm | null
  opts: Readonly<{
    dsaEncoding?: 'ieee-p1363'
    padding?: number
    saltLength?: number
  }>
  signMode: CryptoMode
  /**
   * "rsa": sync for a modulus of at most 2048 bits, pool above (the modulus of
   * an untrusted key is chosen by its owner, up to 4096 bits).
   */
  verifyMode: CryptoMode | 'rsa'
  /** ES256K: verify only signatures with 0 < r, s < n, in low-S form */
  normalize?: 'low-s'
}>

const NO_OPTS = Object.freeze({})
const ECDSA_OPTS = Object.freeze({ dsaEncoding: 'ieee-p1363' as const })
const PKCS1_OPTS = Object.freeze({ padding: constants.RSA_PKCS1_PADDING })
// @NOTE Node's verify defaults to RSA_PSS_SALTLEN_AUTO, which accepts any salt
// length: RFC 7518 §3.5 requires the hash length, on sign and verify.
const PSS_OPTS = Object.freeze({
  padding: constants.RSA_PKCS1_PSS_PADDING,
  saltLength: constants.RSA_PSS_SALTLEN_DIGEST,
})

function entry(value: AlgorithmEntry): AlgorithmEntry {
  return Object.freeze(value)
}

function hmac(hash: JwsHashAlgorithm): AlgorithmEntry {
  return entry({
    keyType: 'secret',
    hash,
    opts: NO_OPTS,
    signMode: 'sync',
    verifyMode: 'sync',
  })
}

function rsa(hash: JwsHashAlgorithm, opts: AlgorithmEntry['opts']) {
  return entry({
    keyType: 'rsa',
    hash,
    opts,
    signMode: 'pool',
    verifyMode: 'rsa',
  })
}

function mlDsa(keyType: 'ml-dsa-44' | 'ml-dsa-65' | 'ml-dsa-87') {
  return entry({
    keyType,
    hash: null,
    opts: NO_OPTS,
    signMode: 'pool',
    verifyMode: 'pool',
  })
}

/**
 * How node:crypto signs and verifies with each algorithm. EdDSA and ML-DSA
 * never take a `context` (with one, node switches Ed25519 to Ed25519ctx).
 */
export const ALG_TABLE: { readonly [A in JwsAlgorithm]: AlgorithmEntry } =
  Object.freeze({
    HS256: hmac('sha256'),
    HS384: hmac('sha384'),
    HS512: hmac('sha512'),
    RS256: rsa('sha256', PKCS1_OPTS),
    RS384: rsa('sha384', PKCS1_OPTS),
    RS512: rsa('sha512', PKCS1_OPTS),
    PS256: rsa('sha256', PSS_OPTS),
    PS384: rsa('sha384', PSS_OPTS),
    PS512: rsa('sha512', PSS_OPTS),
    // @NOTE ES256 verify (42-55 µs) stays on the pool until benchmarked on
    // fleet hardware.
    ES256: entry({
      keyType: 'ec',
      namedCurve: 'prime256v1',
      hash: 'sha256',
      opts: ECDSA_OPTS,
      signMode: 'sync',
      verifyMode: 'pool',
    }),
    ES384: entry({
      keyType: 'ec',
      namedCurve: 'secp384r1',
      hash: 'sha384',
      opts: ECDSA_OPTS,
      signMode: 'pool',
      verifyMode: 'pool',
    }),
    ES512: entry({
      keyType: 'ec',
      namedCurve: 'secp521r1',
      hash: 'sha512',
      opts: ECDSA_OPTS,
      signMode: 'pool',
      verifyMode: 'pool',
    }),
    ES256K: entry({
      keyType: 'ec',
      namedCurve: 'secp256k1',
      hash: 'sha256',
      opts: ECDSA_OPTS,
      signMode: 'pool',
      verifyMode: 'pool',
      normalize: 'low-s',
    }),
    Ed25519: entry({
      keyType: 'ed25519',
      hash: null,
      opts: NO_OPTS,
      signMode: 'sync',
      verifyMode: 'pool',
    }),
    EdDSA: entry({
      keyType: 'ed25519',
      hash: null,
      opts: NO_OPTS,
      signMode: 'sync',
      verifyMode: 'pool',
    }),
    'ML-DSA-44': mlDsa('ml-dsa-44'),
    'ML-DSA-65': mlDsa('ml-dsa-65'),
    'ML-DSA-87': mlDsa('ml-dsa-87'),
  })

/** The largest RSA modulus, in bits, verified synchronously */
export const RSA_SYNC_VERIFY_MAX_BITS = 2048
