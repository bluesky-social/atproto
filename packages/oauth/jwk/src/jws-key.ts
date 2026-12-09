import { base64urlByteLength } from './base64url.js'
import {
  JoseError,
  JwkError,
  JwsAlgorithmNotAllowedError,
  JwsSignatureError,
  JwtCreateError,
} from './errors.js'
import { computeJwkThumbprint } from './jkt.js'
import { isPrivateJwk } from './jwk.js'
import {
  JWS_ALGORITHM_INFO,
  type JwsAlgorithm,
  type JwsHashAlgorithm,
} from './jws-algorithms.js'
import { type ParsedCompactJws, encodeCompactJws, toJsonObject } from './jws.js'
import {
  type VerifyOptions,
  type VerifyResult,
  parseJwtForVerification,
  verifyJwtPayload,
} from './jwt-verify.js'
import type { JwtPayload, SignedJwt } from './jwt.js'
import { type JwtSignHeader, Key } from './key.js'
import type { Awaitable } from './util.js'

/**
 * A key that signs and verifies JWS itself, on a platform backend: the only
 * kind of key that verifies. A backend implements three primitives; this class
 * applies everything else (algorithm and header checks, encoding, signature
 * lengths, claims validation), and classifies the primitives' failures.
 */
export abstract class JwsKey extends Key {
  /**
   * Signs the JWS Signing Input with `alg`, which is one of this key's
   * {@link algorithms}. ECDSA signatures are in IEEE P1363 format (R || S).
   */
  protected abstract signBytes(
    alg: JwsAlgorithm,
    input: Uint8Array<ArrayBuffer>,
  ): Awaitable<Uint8Array>

  /**
   * Verifies a signature of the length `alg` produces with this key (checked
   * before this is called).
   *
   * @returns `false` if the signature does not match: never throws because of
   * the signature bytes
   */
  protected abstract verifyBytes(
    alg: JwsAlgorithm,
    input: Uint8Array<ArrayBuffer>,
    signature: Uint8Array<ArrayBuffer>,
  ): Awaitable<boolean>

  protected abstract digest(
    hash: JwsHashAlgorithm,
    data: Uint8Array,
  ): Awaitable<Uint8Array>

  /**
   * Signs a JWT. The header's "kid" must be this key's, which is stamped on
   * it, and an embedded "jwk" (DPoP) must hold no private member. "exp", "iat"
   * and "nbf", when present, must be NumericDates our own validator accepts.
   *
   * @throws {JwkError} if this key is public, is not allowed to sign
   * ("key_ops") or cannot be used with `header.alg`, or the header does not fit
   * the key
   * @throws {JwtCreateError} if the header or payload is invalid, or signing
   * fails
   */
  async createJwt(
    header: JwtSignHeader,
    payload: JwtPayload,
  ): Promise<SignedJwt> {
    // @NOTE Checked here, before signBytes, so that every backend refuses a
    // public key, or one whose "key_ops" lack "sign", with the same error.
    if (!this.isPrivate) {
      throw new JwkError('A public key cannot sign')
    }
    const { keyOps } = this
    if (keyOps !== undefined && !keyOps.includes('sign')) {
      throw new JwkError('Key is not allowed to sign ("key_ops")')
    }

    // @NOTE Checked on what is signed: "toJSON" can make it differ from
    // `header` (e.g. substitute a private "jwk")
    const signed = toJsonObject(header, 'header')
    const alg = signed.alg as JwsAlgorithm
    const { kid, jwk } = signed
    if (!(this.algorithms as readonly unknown[]).includes(alg)) {
      throw new JwkError('Key cannot be used with this "alg" (Algorithm)')
    }
    if (kid !== undefined && kid !== this.kid) {
      throw new JwkError('JWT "kid" (Key ID) does not match the key')
    }
    if (jwk != null && typeof jwk === 'object' && isPrivateJwk(jwk)) {
      throw new JwkError('JWT "jwk" (JSON Web Key) must not be private')
    }

    // @NOTE encodeCompactJws checks the header and NumericDate claims, and
    // wraps a non-JoseError failure of the primitive in a JwtCreateError.
    return encodeCompactJws(
      { ...signed, alg, kid: this.kid },
      payload,
      async (input) => {
        const signature = await this.signBytes(alg, input)
        if (
          !(signature instanceof Uint8Array) ||
          signature.length !== this.#signatureLength(alg)
        ) {
          throw new JwtCreateError('Signing produced an invalid signature')
        }
        return alg === 'ES256K' ? normalizeLowS(signature) : signature
      },
    )
  }

  /**
   * Verifies a JWT signed by this key: syntax, header policy, signature, then
   * claims (in jose's order).
   *
   * @throws {Error} if an option is invalid
   * @throws {JwtVerifyError} if the token is invalid
   * @throws {JwkError} if the platform fails to verify with this key
   */
  async verifyJwt<C extends string = never>(
    token: string,
    options: VerifyOptions<C>,
  ): Promise<VerifyResult<C>> {
    const jws = parseJwtForVerification(token, options)
    if ((await this.verifyJws(jws)) !== true) throw new JwsSignatureError()
    return verifyJwtPayload(jws, options)
  }

  /**
   * Verifies the signature of a parsed token, and nothing else: the
   * {@link Keyset} and the untrusted-key verifiers parse a token once.
   *
   * @returns `false` if the signature has the wrong length or does not match.
   * Callers count only `true`, as this method may be overridden.
   * @throws {JwsAlgorithmNotAllowedError} if this key cannot be used with the
   * token's "alg"
   * @throws {JwkError} if the platform fails to verify with this key
   */
  async verifyJws(jws: ParsedCompactJws): Promise<boolean> {
    const alg = jws.header.alg as JwsAlgorithm
    if (!(this.algorithms as readonly unknown[]).includes(alg)) {
      throw new JwsAlgorithmNotAllowedError()
    }

    // @NOTE A primitive may throw on a signature of the wrong length (e.g.
    // node's timingSafeEqual): such a token is invalid, not a platform fault.
    if (jws.signature.length !== this.#signatureLength(alg)) return false

    try {
      return (
        (await this.verifyBytes(alg, jws.signingInput, jws.signature)) === true
      )
    } catch (cause) {
      if (cause instanceof JoseError) throw cause
      throw new JwkError('Unable to verify the signature', { cause })
    }
  }

  /**
   * @throws {JwkError} if the digest fails
   */
  async deriveJwkThumbprint(
    hash: JwsHashAlgorithm = 'sha256',
  ): Promise<string> {
    return computeJwkThumbprint(
      this.jwk,
      (digestHash, data) => this.digest(digestHash, data),
      hash,
    )
  }

  /**
   * In bytes. RSA signatures are as long as the modulus.
   */
  #signatureLength(alg: JwsAlgorithm): number {
    const { signatureLength } = JWS_ALGORITHM_INFO[alg]
    if (signatureLength !== undefined) return signatureLength

    const { n } = this.jwk as { n?: unknown }
    return (typeof n === 'string' ? base64urlByteLength(n) : null) ?? -1
  }
}

/**
 * Replaces an ES256K signature's S with N - S when S > N / 2 (low-S form, as
 * Bitcoin and atproto require), which is as valid a signature.
 */
function normalizeLowS(signature: Uint8Array): Uint8Array {
  const n = BigInt(
    '0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141',
  )
  const s = bytesToBigInt(signature.subarray(32, 64))
  if (s <= n >> BigInt(1) || s >= n) return signature

  const result = new Uint8Array(64)
  result.set(signature.subarray(0, 32))
  let lowS = n - s
  for (let i = 63; i >= 32; i--) {
    result[i] = Number(lowS & BigInt(0xff))
    lowS >>= BigInt(8)
  }
  return result
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let value = BigInt(0)
  for (const byte of bytes) value = (value << BigInt(8)) | BigInt(byte)
  return value
}
