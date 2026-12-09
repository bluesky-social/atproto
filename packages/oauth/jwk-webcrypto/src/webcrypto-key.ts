import {
  JWS_ALGORITHM_INFO,
  type Jwk,
  JwkError,
  JwkUnsupportedError,
  type JwsAlgorithm,
  type JwsHashAlgorithm,
  JwsKey,
  type PublicJwk,
  base64urlDecode,
  extractJktComponents,
} from '@atproto/jwk'
import { digest } from './digest.js'
import { isSupportedAlgorithm, requireSubtleCrypto } from './supports.js'
import {
  WEBCRYPTO_ALGORITHMS,
  type WebcryptoAlgorithm,
  jwsAlgorithmForKeyAlgorithm,
} from './webcrypto-algorithms.js'

/**
 * A key that signs and verifies with the WebCrypto API.
 */
export abstract class WebcryptoKey extends JwsKey {
  /**
   * The CryptoKey to sign or verify with `alg`, one of this key's
   * {@link algorithms}. Implementations cache it per (alg, usage). Verifying
   * always uses a public CryptoKey: WebCrypto refuses to verify with a private
   * one.
   *
   * @throws {JwkUnsupportedError} if the runtime does not support `alg`
   * @throws {JwkError} if this key cannot be used this way
   */
  protected abstract getCryptoKey(
    alg: JwsAlgorithm,
    usage: 'sign' | 'verify',
  ): Promise<CryptoKey>

  protected async signBytes(
    alg: JwsAlgorithm,
    input: Uint8Array<ArrayBuffer>,
  ): Promise<Uint8Array> {
    const cryptoKey = await this.getCryptoKey(alg, 'sign')
    const signature = await requireSubtleCrypto().sign(
      webcryptoAlgorithm(alg).sign,
      cryptoKey,
      input,
    )
    return new Uint8Array(signature)
  }

  protected async verifyBytes(
    alg: JwsAlgorithm,
    input: Uint8Array<ArrayBuffer>,
    signature: Uint8Array<ArrayBuffer>,
  ): Promise<boolean> {
    const cryptoKey = await this.getCryptoKey(alg, 'verify')
    return requireSubtleCrypto().verify(
      webcryptoAlgorithm(alg).sign,
      cryptoKey,
      signature,
      input,
    )
  }

  protected digest(
    hash: JwsHashAlgorithm,
    data: Uint8Array,
  ): Promise<Uint8Array> {
    return digest(hash, data)
  }
}

const INTERNAL = Symbol('WebcryptoKeyPairKey')

let constructKeyPairKey: (
  jwk: Readonly<PublicJwk>,
  cryptoKeyPair: CryptoKeyPair,
) => WebcryptoKeyPairKey

/**
 * Builds a {@link WebcryptoKeyPairKey} from a pair `importKey()` has checked,
 * and the JWK it exported from the pair's public key.
 *
 * @note Not exported by the package
 */
export function createKeyPairKey(
  jwk: Readonly<PublicJwk>,
  cryptoKeyPair: CryptoKeyPair,
): WebcryptoKeyPairKey {
  return constructKeyPairKey(jwk, cryptoKeyPair)
}

/**
 * A key backed by a CryptoKeyPair, whose private key need not be extractable
 * (e.g. one stored in IndexedDB). Its {@link jwk} is the public key's. Get one
 * from `importKey(cryptoKeyPair)`, or from `generateKey()`.
 */
export class WebcryptoKeyPairKey extends WebcryptoKey {
  static {
    constructKeyPairKey = (jwk, cryptoKeyPair) =>
      new WebcryptoKeyPairKey(INTERNAL, jwk, cryptoKeyPair)
  }

  readonly cryptoKeyPair: CryptoKeyPair

  // @NOTE Only importKey() can tie a JWK to a pair: it exports the JWK from
  // the pair's public key, once it has checked the pair.
  private constructor(
    token: unknown,
    jwk: Readonly<PublicJwk>,
    cryptoKeyPair: CryptoKeyPair,
  ) {
    if (token !== INTERNAL) {
      throw new JwkError('Use importKey() to load a CryptoKeyPair')
    }
    super(jwk)

    // A CryptoKey is bound to one curve, hash and padding: so must be each of
    // the key's algorithms
    const { privateKey, publicKey } = cryptoKeyPair
    const keyAlg = jwsAlgorithmForKeyAlgorithm(publicKey.algorithm)
    const bound = this.algorithms.every(
      (alg) =>
        jwsAlgorithmForKeyAlgorithm(WEBCRYPTO_ALGORITHMS[alg]?.key) === keyAlg,
    )
    if (keyAlg === undefined || !bound) {
      throw new JwkError('The JWK does not match the CryptoKeyPair')
    }

    this.cryptoKeyPair = Object.freeze({ privateKey, publicKey })
  }

  override get jwk(): Readonly<PublicJwk> {
    return super.jwk as Readonly<PublicJwk>
  }

  /** A key pair can sign */
  override get isPrivate(): true {
    return true
  }

  /** The private key is never exported */
  override get privateJwk(): undefined {
    return undefined
  }

  protected async getCryptoKey(
    _alg: JwsAlgorithm,
    usage: 'sign' | 'verify',
  ): Promise<CryptoKey> {
    return usage === 'sign'
      ? this.cryptoKeyPair.privateKey
      : this.cryptoKeyPair.publicKey
  }
}

/**
 * A key backed by its JWK (private, public, or an HMAC secret), imported into
 * WebCrypto once per algorithm and usage: a JWK without "alg" (RSA, Ed25519,
 * oct) may be used with several algorithms, and a CryptoKey with only one.
 *
 * @note Not exported by the package: `importKey()` and `importPublicJwk()`
 * create it.
 */
export class WebcryptoJwkKey extends WebcryptoKey {
  readonly #cryptoKeys = new Map<string, Promise<CryptoKey>>()

  /**
   * Imports the CryptoKey of the key's first supported algorithm right away,
   * so that key material WebCrypto rejects fails here rather than on first
   * use. A private asymmetric key is also checked by signing and verifying
   * once: WebCrypto need not check that its public members match its private
   * ones (Node.js 22 does not for RSA).
   *
   * @throws {JwkUnsupportedError} if the runtime supports none of the key's
   * algorithms (checked before any WebCrypto call)
   * @throws {JwkError} if the JWK is invalid, an HMAC secret is shorter than
   * its algorithm requires (RFC 7518 §3.2), WebCrypto rejects the key, or its
   * private and public members do not match
   */
  static async create(jwk: Readonly<Jwk>): Promise<WebcryptoJwkKey> {
    const key = new WebcryptoJwkKey(jwk)

    const alg = key.algorithms.find(isSupportedAlgorithm)
    if (alg === undefined) {
      throw new JwkUnsupportedError('Unsupported key algorithm')
    }

    const { jwk: keyJwk } = key
    if (keyJwk.kty === 'oct') {
      const length = base64urlDecode(keyJwk.k)?.length ?? 0
      for (const keyAlg of key.algorithms) {
        if (length < JWS_ALGORITHM_INFO[keyAlg].minSecretLength!) {
          throw new JwkError(
            'HMAC secret shorter than its algorithm requires (RFC 7518 §3.2)',
          )
        }
      }
    }

    if (!key.isPrivate) await key.getCryptoKey(alg, 'verify')
    else if (keyJwk.kty === 'oct') await key.getCryptoKey(alg, 'sign')
    else {
      await assertKeyPair(alg, {
        privateKey: await key.getCryptoKey(alg, 'sign'),
        publicKey: await key.getCryptoKey(alg, 'verify'),
      })
    }
    return key
  }

  protected getCryptoKey(
    alg: JwsAlgorithm,
    usage: 'sign' | 'verify',
  ): Promise<CryptoKey> {
    const id = `${usage} ${alg}`
    const cached = this.#cryptoKeys.get(id)
    if (cached) return cached

    const promise = this.#importCryptoKey(alg, usage)
    this.#cryptoKeys.set(id, promise)
    // A failed import is not cached
    promise.catch(() => {
      if (this.#cryptoKeys.get(id) === promise) this.#cryptoKeys.delete(id)
    })
    return promise
  }

  async #importCryptoKey(
    alg: JwsAlgorithm,
    usage: 'sign' | 'verify',
  ): Promise<CryptoKey> {
    if (!isSupportedAlgorithm(alg)) {
      throw new JwkUnsupportedError('Unsupported key algorithm')
    }
    if (usage === 'sign' && !this.isPrivate) {
      throw new JwkError('A public key cannot sign')
    }

    const subtle = requireSubtleCrypto()
    try {
      return await subtle.importKey(
        'jwk',
        keyMaterial(this.jwk, usage),
        webcryptoAlgorithm(alg).key,
        false,
        [usage],
      )
    } catch (cause) {
      throw new JwkError('Unable to import the key', { cause })
    }
  }
}

const PRIVATE_KEY_MEMBERS = Object.freeze([
  'd',
  'p',
  'q',
  'dp',
  'dq',
  'qi',
  'priv',
] as const)

/**
 * The members of a JWK that WebCrypto needs to import its public part (or
 * its secret) or, to sign, its private part: AKP keys require "alg" (RFC
 * 9964). "key_ops", "use" and "ext" are left out, as WebCrypto checks them
 * against the requested usages and extractability.
 */
export function keyMaterial(
  jwk: Readonly<Jwk>,
  usage: 'sign' | 'verify',
): JsonWebKey {
  const material: Record<string, string> = { ...extractJktComponents(jwk) }
  if (usage === 'sign') {
    for (const name of PRIVATE_KEY_MEMBERS) {
      const value = (jwk as Record<string, unknown>)[name]
      if (typeof value === 'string') material[name] = value
    }
  }
  return material as JsonWebKey
}

/**
 * Signs once with `privateKey` and verifies with `publicKey`, as WebCrypto
 * need not check that they belong together: neither when importing a private
 * JWK (Node.js 22 does not for RSA), nor for two CryptoKeys (e.g. a corrupted
 * IndexedDB record).
 *
 * @throws {JwkError} unless the signature verifies
 * @note Not exported by the package
 */
export async function assertKeyPair(
  alg: JwsAlgorithm,
  { privateKey, publicKey }: CryptoKeyPair,
): Promise<void> {
  const { sign: params } = webcryptoAlgorithm(alg)
  const subtle = requireSubtleCrypto()
  const input = new Uint8Array(32)

  let verified: boolean
  try {
    const signature = await subtle.sign(params, privateKey, input)
    verified = await subtle.verify(params, publicKey, signature, input)
  } catch (cause) {
    throw new JwkError('Unable to check the key pair', { cause })
  }
  if (verified !== true) {
    throw new JwkError('The private and public keys do not match')
  }
}

function webcryptoAlgorithm(alg: JwsAlgorithm): WebcryptoAlgorithm {
  const params = WEBCRYPTO_ALGORITHMS[alg]
  if (!params) throw new JwkUnsupportedError('Unsupported key algorithm')
  return params
}
