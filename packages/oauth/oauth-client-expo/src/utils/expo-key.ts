import {
  JwkError,
  JwkUnsupportedError,
  type JwsHashAlgorithm,
  JwtCreateError,
  type JwtPayload,
  type JwtSignHeader,
  Key,
  type SignedJwt,
  computeJwkThumbprint,
  isPrivateJwk,
} from '@atproto/oauth-client'
import type { NativeJwk } from '../ExpoAtprotoOAuthClientModule.js'
import { default as NativeModule } from '../ExpoAtprotoOAuthClientModule.js'

export class ExpoKey extends Key {
  /**
   * @throws {JwkError} if the native digest fails (it only implements sha256)
   */
  async deriveJwkThumbprint(
    hash: JwsHashAlgorithm = 'sha256',
  ): Promise<string> {
    return computeJwkThumbprint(
      this.jwk,
      (h, data) => NativeModule.digest(data, h),
      hash,
    )
  }

  /**
   * Signs a JWT with the native module, applying the checks of
   * `JwsKey.createJwt`, which this key does not inherit: the key must be
   * private and allowed to sign, the header's "kid" must be this key's, which
   * is stamped on it, an embedded "jwk" (DPoP) must hold no private member, and
   * "exp", "iat" and "nbf", when present, must be NumericDates our own
   * validator accepts.
   *
   * @throws {JwkError} if this key is public, is not allowed to sign
   * ("key_ops") or cannot be used with `header.alg`, or the header does not fit
   * the key
   * @throws {JwtCreateError} if the header or payload is invalid, or the
   * native module fails to sign
   */
  async createJwt(
    header: JwtSignHeader,
    payload: JwtPayload,
  ): Promise<SignedJwt> {
    if (!this.isPrivate) {
      throw new JwkError('A public key cannot sign')
    }
    const { keyOps } = this
    if (keyOps !== undefined && !keyOps.includes('sign')) {
      throw new JwkError('Key is not allowed to sign ("key_ops")')
    }

    // @NOTE Checked on what is signed: "toJSON" can make it differ from
    // `header` (e.g. substitute a private "jwk")
    const signed: Record<string, unknown> = JSON.parse(
      stringifyObject(header, 'header'),
    )
    const { alg, kid, jwk } = signed
    if (!(this.algorithms as readonly unknown[]).includes(alg)) {
      throw new JwkError('Key cannot be used with this "alg" (Algorithm)')
    }
    if (kid !== undefined && kid !== this.kid) {
      throw new JwkError('JWT "kid" (Key ID) does not match the key')
    }
    if (jwk != null && typeof jwk === 'object' && isPrivateJwk(jwk)) {
      throw new JwkError('JWT "jwk" (JSON Web Key) must not be private')
    }

    const headerJson = JSON.stringify({ ...signed, kid: this.kid })
    const payloadJson = stringifyObject(payload, 'payload')

    // @NOTE Checked on what is signed: "toJSON" can make it differ from
    // `payload` (e.g. `Infinity` is serialized as `null`)
    const claims = JSON.parse(payloadJson) as Record<string, unknown>
    for (const claim of ['exp', 'iat', 'nbf'] as const) {
      if (claims[claim] !== undefined && !isNumericDate(claims[claim])) {
        throw new JwtCreateError(`Invalid "${claim}" claim`)
      }
    }

    try {
      return await NativeModule.createJwt(
        headerJson,
        payloadJson,
        this.jwk as NativeJwk,
      )
    } catch (cause) {
      throw new JwtCreateError('Unable to sign the JWT', { cause })
    }
  }

  /**
   * @throws {JwkUnsupportedError} if `algs` does not include ES256, the only
   * algorithm the native modules implement
   * @throws {JwkError} if the native module fails to generate a key
   */
  static async generate(algs: readonly string[]): Promise<ExpoKey> {
    if (!algs.includes('ES256')) {
      throw new JwkUnsupportedError('None of the algorithms is supported')
    }

    let jwk: NativeJwk
    try {
      jwk = await NativeModule.generatePrivateJwk('ES256')
    } catch (cause) {
      throw new JwkError('Unable to generate a key', { cause })
    }
    return new ExpoKey({ ...jwk, key_ops: ['sign'] })
  }
}

/**
 * The NumericDate rule of `@atproto/jwk`'s JWT claims validator (which does not
 * export it): a JSON number with 0 ≤ value < 253402300800 (10000-01-01).
 */
function isNumericDate(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value < 253402300800
}

function stringifyObject(value: object, what: string): string {
  let json: string | undefined
  try {
    json = JSON.stringify(value)
  } catch (cause) {
    throw new JwtCreateError(`Unable to serialize the JWT ${what}`, { cause })
  }
  if (json === undefined || json.charCodeAt(0) !== 0x7b /* { */) {
    throw new JwtCreateError(`The JWT ${what} must be a JSON object`)
  }
  return json
}
