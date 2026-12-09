import {
  type JsonWebKey,
  type KeyObject,
  createHmac,
  createPrivateKey,
  createPublicKey,
  createSecretKey,
  sign,
  timingSafeEqual,
  verify,
} from 'node:crypto'
import {
  type Jwk,
  JwkError,
  type JwsAlgorithm,
  type JwsHashAlgorithm,
  JwsKey,
  base64urlDecode,
} from '@atproto/jwk'
import { ALG_TABLE, RSA_SYNC_VERIFY_MAX_BITS } from './algorithms.js'
import {
  akpImportChecksPublicKey,
  assertSupportedAlgorithms,
  privateJwkImportChecksPublicKey,
} from './capability.js'
import { digest as computeDigest } from './digest.js'
import { toLowS } from './secp256k1.js'
import { onPool, toNodeJwk } from './util.js'

/**
 * An HMAC secret (HS256, HS384, HS512). Signing and verifying are synchronous.
 */
export class NodeSecretKey extends JwsKey {
  readonly #secret: KeyObject

  /**
   * The minimum secret length (RFC 7518 §3.2) is the importer's to check.
   *
   * @throws {JwkError} if the JWK is not a valid "oct" JWK
   */
  constructor(jwk: Readonly<Jwk>) {
    super(jwk)
    const { kty, k } = this.jwk as { kty: string; k?: string }
    if (kty !== 'oct' || k === undefined) {
      throw new JwkError('Expected an "oct" JWK')
    }
    assertSupportedAlgorithms(this.algorithms)
    // @NOTE jwkSchema only accepts canonical base64url "k", which
    // base64urlDecode (strict) decodes. Never createSecretKey(k, 'base64url'),
    // which ignores invalid characters.
    this.#secret = createSecret(base64urlDecode(k))
  }

  protected signBytes(alg: JwsAlgorithm, input: Uint8Array): Uint8Array {
    return this.#hmac(alg, input)
  }

  protected verifyBytes(
    alg: JwsAlgorithm,
    input: Uint8Array,
    signature: Uint8Array,
  ): boolean {
    const mac = this.#hmac(alg, input)
    // @NOTE timingSafeEqual throws on a length mismatch
    return mac.length === signature.length && timingSafeEqual(mac, signature)
  }

  protected digest(hash: JwsHashAlgorithm, data: Uint8Array): Uint8Array {
    return computeDigest(hash, data)
  }

  #hmac(alg: JwsAlgorithm, input: Uint8Array): Uint8Array {
    return createHmac(ALG_TABLE[alg].hash!, this.#secret).update(input).digest()
  }
}

/**
 * KeyObjects already made for a JWK: generated with it, or the input it was
 * exported from.
 */
export type KeyObjects = {
  privateKey?: KeyObject
  publicKey?: KeyObject
  /** The private and public keys were generated together */
  generated?: boolean
}

/**
 * A public or private key of any asymmetric algorithm. Its KeyObjects are made
 * once; verifying uses the public one, made from the JWK's public members.
 */
export class NodeAsymmetricKey extends JwsKey {
  readonly #privateKey: KeyObject | undefined
  readonly #publicKey: KeyObject
  readonly #syncRsaVerify: boolean

  /**
   * A private key's public members must match its private ones. node:crypto
   * checks that on some versions only, never for PEM, SEC1 or KeyObject input,
   * and never an RSA JWK's private exponents: any key it may not have checked
   * is checked here, by signing and verifying once (AKP: by comparing "pub"
   * with the one it derives).
   *
   * @throws {JwkUnsupportedError} if node:crypto does not support the key's
   * algorithms on this runtime
   * @throws {JwkError} if the JWK is invalid, or its private and public members
   * do not match
   */
  constructor(jwk: Readonly<Jwk>, keyObjects: KeyObjects = {}) {
    super(jwk)
    const { kty } = this.jwk
    if (kty === 'oct') throw new JwkError('Expected an asymmetric JWK')
    assertSupportedAlgorithms(this.algorithms)

    const publicKey =
      keyObjects.publicKey ?? importPublicKey(toNodeJwk(this.jwk, false))

    let privateKey: KeyObject | undefined
    if (this.isPrivate) {
      const [alg] = this.algorithms
      if (keyObjects.privateKey !== undefined) {
        privateKey = keyObjects.privateKey
        if (keyObjects.generated !== true) {
          assertKeyPair(alg, privateKey, publicKey)
        }
      } else {
        privateKey = importPrivateKey(toNodeJwk(this.jwk, true))
        if (kty === 'AKP') {
          if (!akpImportChecksPublicKey()) {
            assertAkpPublicKey(privateKey, (this.jwk as { pub: string }).pub)
          }
        } else if (kty === 'RSA' || !privateJwkImportChecksPublicKey()) {
          // @NOTE Where node:crypto checks an RSA JWK (Node ≥ 24.22), it
          // checks "n" against "p" and "q" only: with "d" and "dp" (or "qi")
          // of another key, both of OpenSSL's signing paths are wrong.
          assertKeyPair(alg, privateKey, publicKey)
        }
      }
    }

    this.#privateKey = privateKey
    this.#publicKey = publicKey
    this.#syncRsaVerify =
      (publicKey.asymmetricKeyDetails?.modulusLength ?? Infinity) <=
      RSA_SYNC_VERIFY_MAX_BITS
  }

  protected signBytes(
    alg: JwsAlgorithm,
    input: Uint8Array,
  ): Uint8Array | Promise<Uint8Array> {
    const key = this.#privateKey
    if (key === undefined) throw new JwkError('A public key cannot sign')

    const { hash, opts, signMode } = ALG_TABLE[alg]
    const options = { ...opts, key }
    if (signMode === 'sync') return sign(hash, input, options)
    return onPool<Uint8Array>((callback) =>
      sign(hash, input, options, callback),
    )
  }

  protected verifyBytes(
    alg: JwsAlgorithm,
    input: Uint8Array,
    signature: Uint8Array,
  ): boolean | Promise<boolean> {
    const { hash, opts, verifyMode, normalize } = ALG_TABLE[alg]

    let sig: Uint8Array | null = signature
    if (normalize === 'low-s') {
      // High-S is accepted: half the signatures of other signers have it
      sig = toLowS(signature)
      if (sig === null) return false
    }

    const options = { ...opts, key: this.#publicKey }
    if (
      verifyMode === 'sync' ||
      (verifyMode === 'rsa' && this.#syncRsaVerify)
    ) {
      return verify(hash, input, options, sig)
    }
    const s = sig
    return onPool<boolean>((callback) =>
      verify(hash, input, options, s, callback),
    )
  }

  protected digest(hash: JwsHashAlgorithm, data: Uint8Array): Uint8Array {
    return computeDigest(hash, data)
  }
}

const KEY_PAIR_CHECK_INPUT = new TextEncoder().encode(
  '@atproto/jwk-node key pair check',
)

/**
 * @throws {JwkError} unless a signature by `privateKey` verifies with
 * `publicKey`
 */
function assertKeyPair(
  alg: JwsAlgorithm,
  privateKey: KeyObject,
  publicKey: KeyObject,
): void {
  const { hash, opts } = ALG_TABLE[alg]
  let verified: boolean
  try {
    const signature = sign(hash, KEY_PAIR_CHECK_INPUT, {
      ...opts,
      key: privateKey,
    })
    verified = verify(
      hash,
      KEY_PAIR_CHECK_INPUT,
      { ...opts, key: publicKey },
      signature,
    )
  } catch (cause) {
    throw new JwkError('Unable to check the key pair', { cause })
  }
  if (verified !== true) {
    throw new JwkError('The private and public keys do not match')
  }
}

function assertAkpPublicKey(privateKey: KeyObject, pub: string): void {
  let derived: unknown
  try {
    derived = createPublicKey(privateKey).export({ format: 'jwk' }).pub
  } catch (cause) {
    throw new JwkError('Unable to check the key pair', { cause })
  }
  if (derived !== pub) {
    throw new JwkError('The private and public keys do not match')
  }
}

function createSecret(bytes: Uint8Array | null): KeyObject {
  try {
    if (bytes === null) throw new TypeError('Invalid "k"')
    return createSecretKey(bytes)
  } catch (cause) {
    throw new JwkError('Unable to import the secret', { cause })
  }
}

function importPublicKey(jwk: JsonWebKey): KeyObject {
  try {
    return createPublicKey({ key: jwk, format: 'jwk' })
  } catch (cause) {
    throw new JwkError('Unable to import the public key', { cause })
  }
}

function importPrivateKey(jwk: JsonWebKey): KeyObject {
  try {
    return createPrivateKey({ key: jwk, format: 'jwk' })
  } catch (cause) {
    throw new JwkError('Unable to import the private key', { cause })
  }
}
