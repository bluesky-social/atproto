import {
  JWS_ALGORITHM_INFO,
  type Jwk,
  JwkError,
  type JwkPlatform,
  JwkUnsupportedError,
  type JwsAlgorithm,
  type PublicJwk,
  isPrivateJwk,
  publicJwkSchema,
} from '@atproto/jwk'
import { digest } from './digest.js'
import {
  getSupportedAlgorithms,
  isSupportedAlgorithm,
  requireSubtleCrypto,
} from './supports.js'
import {
  generateKeyParams,
  jwsAlgorithmForKeyAlgorithm,
} from './webcrypto-algorithms.js'
import {
  WebcryptoJwkKey,
  type WebcryptoKey,
  type WebcryptoKeyPairKey,
  assertKeyPair,
  createKeyPairKey,
  keyMaterial,
} from './webcrypto-key.js'

/**
 * A JWK (private, public, or an HMAC secret), its JSON, or a CryptoKeyPair
 * (e.g. loaded from IndexedDB).
 */
export type WebcryptoKeyInput = Jwk | string | CryptoKeyPair

export type ImportKeyOptions = {
  /** Must agree with the "kid" the JWK carries, if any */
  kid?: string
  /**
   * Binds a key to one algorithm. Must agree with the "alg" the JWK carries,
   * if any.
   */
  alg?: JwsAlgorithm
}

export type GenerateKeyOptions = {
  kid?: string
  /**
   * Generates an extractable key, backed by its private JWK, rather than a
   * {@link WebcryptoKeyPairKey} whose private key cannot be exported (the
   * default). HMAC secrets are always extractable.
   */
  extractable?: boolean
}

/**
 * Imports a key from a JWK, its JSON, or a CryptoKeyPair. A JWK is imported
 * into WebCrypto right away, for its first algorithm the runtime supports, and
 * for any other one on first use. A private asymmetric JWK, and a
 * CryptoKeyPair, are checked by signing and verifying once.
 *
 * @throws {JwkUnsupportedError} if the runtime supports none of the key's
 * algorithms (see {@link getSupportedAlgorithms})
 * @throws {JwkError} if the key is invalid, an HMAC secret is shorter than its
 * algorithm requires (RFC 7518 §3.2), WebCrypto rejects the key, or its
 * private and public halves do not match
 */
export async function importKey(
  input: WebcryptoKeyInput,
  options?: ImportKeyOptions,
): Promise<WebcryptoKey> {
  if (isCryptoKeyPair(input)) return importCryptoKeyPair(input, options)

  const jwk = typeof input === 'string' ? parseJwkJson(input) : input
  return WebcryptoJwkKey.create(bindOptions(jwk, options))
}

/**
 * Imports an untrusted public key: rejects any JWK with a private member. A
 * caller holding peer input re-wraps the {@link JwkError} it throws as a
 * `JwtVerifyError`.
 *
 * @throws {JwkUnsupportedError} if the runtime does not support the key's
 * algorithm
 * @throws {JwkError} if the key is not a valid public JWK, or WebCrypto
 * rejects it
 */
export async function importPublicJwk(
  jwk: unknown,
  options?: { alg?: JwsAlgorithm },
): Promise<WebcryptoKey> {
  if (isObject(jwk) && isPrivateJwk(jwk)) {
    throw new JwkError('Expected a public JWK')
  }

  const result = publicJwkSchema.safeParse(
    bindOptions(jwk, { alg: options?.alg }),
  )
  if (!result.success) {
    throw new JwkError('Invalid public JWK', { cause: result.error })
  }

  return WebcryptoJwkKey.create(result.data)
}

/**
 * Generates a key for the first algorithm of `algs` the runtime supports, or
 * for the next one if that fails: each supported algorithm is tried at most
 * once. Ed25519 keys are usable as both "Ed25519" and "EdDSA" (RFC 9864).
 *
 * @throws {JwkUnsupportedError} if the runtime supports none of `algs`
 * @throws {JwkError} if generating a key fails for each of them
 */
export async function generateKey(
  algs: Iterable<string>,
  options?: GenerateKeyOptions,
): Promise<WebcryptoKey> {
  const tried = new Set<string>()
  const errors: unknown[] = []
  for (const alg of algs) {
    if (tried.has(alg) || !isSupportedAlgorithm(alg)) continue
    tried.add(alg)
    try {
      return await generateKeyFor(alg, options)
    } catch (err) {
      errors.push(err)
    }
  }

  if (errors.length === 0) {
    throw new JwkUnsupportedError('None of the algorithms is supported')
  }
  throw new JwkError('Unable to generate a key', {
    cause: errors.length === 1 ? errors[0] : new AggregateError(errors),
  })
}

/**
 * The WebCrypto backend of `@atproto/jwk`.
 */
export const jwkPlatform: JwkPlatform = Object.freeze({
  importKey,
  importPublicJwk,
  generateKey,
  getSupportedAlgorithms,
  digest,
})

async function generateKeyFor(
  alg: JwsAlgorithm,
  options?: GenerateKeyOptions,
): Promise<WebcryptoKey> {
  const kid = options?.kid
  const extractable = options?.extractable === true
  // @NOTE A secret has no public half to build a JWK from: the key is backed by
  // its exported JWK
  const isSecret = JWS_ALGORITHM_INFO[alg].family === 'hmac'

  const subtle = requireSubtleCrypto()
  const generated: CryptoKeyPair | CryptoKey = await subtle.generateKey(
    generateKeyParams(alg)!,
    extractable || isSecret,
    ['sign', 'verify'],
  )

  if (isCryptoKeyPair(generated)) {
    if (!extractable) return importCryptoKeyPair(generated, { kid })
    const exported = await subtle.exportKey('jwk', generated.privateKey)
    return WebcryptoJwkKey.create(normalizeJwk(exported, alg, { kid }))
  }

  const exported = await subtle.exportKey('jwk', generated)
  return WebcryptoJwkKey.create(normalizeJwk(exported, alg, { kid }))
}

async function importCryptoKeyPair(
  { privateKey, publicKey }: CryptoKeyPair,
  options?: ImportKeyOptions,
): Promise<WebcryptoKeyPairKey> {
  if (
    !isCryptoKey(privateKey, 'private', 'sign') ||
    !isCryptoKey(publicKey, 'public', 'verify')
  ) {
    throw new JwkError('Invalid CryptoKeyPair')
  }

  const alg = jwsAlgorithmForKeyAlgorithm(publicKey.algorithm)
  if (alg === undefined || !isSupportedAlgorithm(alg)) {
    throw new JwkUnsupportedError('Unsupported CryptoKeyPair algorithm')
  }
  if (jwsAlgorithmForKeyAlgorithm(privateKey.algorithm) !== alg) {
    throw new JwkError('The keys of the CryptoKeyPair do not match')
  }

  let exported: JsonWebKey
  try {
    exported = await requireSubtleCrypto().exportKey('jwk', publicKey)
  } catch (cause) {
    throw new JwkError('Unable to export the public key', { cause })
  }

  // @NOTE The exported public key has no private member
  const jwk = normalizeJwk(exported, alg, options) as PublicJwk
  await assertKeyPair(alg, { privateKey, publicKey })
  return createKeyPairKey(jwk, { privateKey, publicKey })
}

/**
 * The JWK of a key WebCrypto exported, whose algorithm is `alg`: its key
 * material (see {@link keyMaterial}), with:
 * - an "alg" derived from `alg`, as runtimes differ in what they export (e.g.
 *   Safari omits it for EC keys), except for Ed25519 keys (RFC 9864: usable
 *   with both "Ed25519" and "EdDSA") unless `options.alg` binds them;
 * - the `options.kid`;
 * - no "key_ops" or "ext".
 */
function normalizeJwk(
  exported: JsonWebKey,
  alg: JwsAlgorithm,
  options?: ImportKeyOptions,
): Jwk {
  const isEd25519 = JWS_ALGORITHM_INFO[alg].family === 'eddsa'
  if (!isEd25519 && options?.alg !== undefined && options.alg !== alg) {
    throw new JwkError('The "alg" option does not match the key')
  }
  const jwkAlg = isEd25519 ? options?.alg : alg

  return {
    // "alg" is part of an AKP key's material
    ...keyMaterial({ ...exported, alg } as Jwk, 'sign'),
    ...(jwkAlg !== undefined && { alg: jwkAlg }),
    ...(options?.kid !== undefined && { kid: options.kid }),
  } as Jwk
}

/**
 * A copy of `jwk` with the "kid" and "alg" of `options`, which must agree
 * with those it carries.
 */
function bindOptions(jwk: unknown, options?: ImportKeyOptions): Jwk {
  if (!isObject(jwk)) throw new JwkError('Invalid JWK')
  const { kid, alg } = options ?? {}
  if (kid === undefined && alg === undefined) return jwk as Jwk

  const result: Record<string, unknown> = { ...jwk }
  if (kid !== undefined) {
    if (result.kid !== undefined && result.kid !== kid) {
      throw new JwkError('The JWK "kid" does not match the "kid" option')
    }
    result.kid = kid
  }
  if (alg !== undefined) {
    if (result.alg !== undefined && result.alg !== alg) {
      throw new JwkError('The JWK "alg" does not match the "alg" option')
    }
    result.alg = alg
  }
  return result as Jwk
}

function parseJwkJson(json: string): unknown {
  try {
    return JSON.parse(json)
  } catch (cause) {
    throw new JwkError('Invalid JWK JSON', { cause })
  }
}

function isObject(value: unknown): value is object {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isCryptoKeyPair(value: unknown): value is CryptoKeyPair {
  return (
    isObject(value) &&
    'privateKey' in value &&
    'publicKey' in value &&
    !('kty' in value)
  )
}

function isCryptoKey(
  value: unknown,
  type: 'private' | 'public',
  usage: 'sign' | 'verify',
): value is CryptoKey {
  if (!isObject(value)) return false
  const { type: keyType, usages, algorithm } = value as Partial<CryptoKey>
  return (
    keyType === type &&
    Array.isArray(usages) &&
    usages.includes(usage) &&
    isObject(algorithm)
  )
}
