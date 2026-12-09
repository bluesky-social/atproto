import { JwkError } from './errors.js'
import { extractJktComponents } from './jkt.js'
import {
  type BareJwk,
  type Jwk,
  type KeyUsage,
  type PrivateJwk,
  type PublicJwk,
  hasSharedSecretJwk,
  isPrivateJwk,
  jwkSchema,
  pickPublicMembers,
  publicJwkSchema,
} from './jwk.js'
import {
  type JwsAlgorithm,
  type JwsHashAlgorithm,
  jwsAlgorithmsForJwk,
} from './jws-algorithms.js'
import type { JwtPayload, SignedJwt } from './jwt.js'
import { cachedGetter } from './util.js'

export type { Awaitable } from './util.js'

export type KeyMatchOptions = {
  /**
   * "verify" matches any key that can verify, a private key included; "sign"
   * only matches private keys.
   */
  usage?: 'sign' | 'verify'
  kid?: string | readonly string[]
  alg?: string | readonly string[]
  allowRevoked?: boolean
  /**
   * Leeway, in seconds, when checking the key's "nbf" and "exp". `Infinity`
   * skips both checks.
   */
  clockTolerance?: number
  currentDate?: Date
}

/**
 * The protected header of a JWT signed by one key, with one algorithm. The
 * key's "kid", if it has one, is stamped on it.
 */
export type JwtSignHeader = Readonly<{
  alg: JwsAlgorithm
  typ?: string
  kid?: string
  /** For DPoP proofs: never a private key */
  jwk?: BareJwk | PublicJwk
  [param: string]: unknown
}>

const INSPECT = Symbol.for('nodejs.util.inspect.custom')

/**
 * Base class of every key, native ones (which cannot verify) included. See
 * {@link JwsKey} for keys implemented on a JWS backend.
 */
export abstract class Key {
  readonly #jwk: Readonly<Jwk>
  readonly #algorithms: readonly JwsAlgorithm[]

  /**
   * Keeps a validated, deeply frozen copy of the JWK as JSON data: `toJSON()`
   * applies, and unknown or `undefined` members are dropped. The cached
   * getters (`isPrivate`, `publicJwk`, …) cannot outlive a change to it.
   *
   * @throws {JwkError} if the JWK is not valid (with the `ValidationError` as
   * `cause`), or cannot be used for signatures with any JWS algorithm (see
   * {@link jwsAlgorithmsForJwk})
   */
  constructor(jwk: Readonly<Jwk>) {
    const result = jwkSchema.safeParse(jsonCopy(jwk))
    if (!result.success) {
      throw new JwkError('Invalid JWK', { cause: result.error })
    }

    this.#jwk = deepFreeze(result.data)
    this.#algorithms = jwsAlgorithmsForJwk(this.#jwk)
  }

  get jwk(): Readonly<Jwk> {
    return this.#jwk
  }

  @cachedGetter
  get isPrivate(): boolean {
    return isPrivateJwk(this.jwk)
  }

  @cachedGetter
  get isSymetric(): boolean {
    return hasSharedSecretJwk(this.jwk)
  }

  get privateJwk(): Readonly<PrivateJwk> | undefined {
    if (!this.isPrivate) return undefined

    return this.jwk as Readonly<PrivateJwk>
  }

  /**
   * The public JWK of an asymmetric key: a public key's own JWK, or the members
   * of {@link pickPublicMembers} of a private key, with `key_ops: ['verify']`
   * whatever its own "key_ops". Verifying is the only public operation of a
   * JWS key, and relying parties that import keys through WebCrypto (e.g. jose
   * 6) reject a signature key whose "key_ops" holds "encrypt" or "wrapKey".
   */
  @cachedGetter
  get publicJwk(): Readonly<PublicJwk> | undefined {
    if (this.isSymetric) return undefined
    if (!this.isPrivate) return this.jwk as Readonly<PublicJwk>

    // @NOTE Cannot throw: a valid private JWK holds every public member of its
    // key type, and no "use".
    return deepFreeze(
      publicJwkSchema.parse({
        ...pickPublicMembers(this.jwk),
        key_ops: ['verify'],
      }),
    )
  }

  /**
   * The members of the public key that its thumbprint covers (RFC 7638 §3.2,
   * RFC 9964 §6), e.g. for a DPoP proof's "jwk" header.
   */
  @cachedGetter
  get bareJwk(): Readonly<BareJwk> | undefined {
    if (this.isSymetric) return undefined
    return extractJktComponents(this.jwk) as Readonly<BareJwk>
  }

  /**
   * @note Only defined on public keys
   */
  get use(): 'sig' | 'enc' | undefined {
    return this.jwk.use
  }

  get keyOps(): readonly KeyUsage[] | undefined {
    return this.jwk.key_ops
  }

  /**
   * The algorithm the key is bound to, if any. Otherwise, the key can be used
   * with any of its {@link algorithms}.
   *
   * @see {@link https://datatracker.ietf.org/doc/html/rfc7517#section-4.4 RFC 7517 §4.4}
   */
  get alg(): JwsAlgorithm | undefined {
    return this.jwk.alg
  }

  get kid(): string | undefined {
    return this.jwk.kid
  }

  get crv() {
    return (this.jwk as { crv: undefined } | Extract<Jwk, { crv: unknown }>).crv
  }

  /**
   * The JWS algorithms this key can be used with (see
   * {@link jwsAlgorithmsForJwk}): only its {@link alg}, if it has one.
   */
  get algorithms(): readonly JwsAlgorithm[] {
    return this.#algorithms
  }

  get isRevoked(): boolean {
    return this.jwk.revoked != null
  }

  matches({
    allowRevoked = false,
    clockTolerance = 0,
    currentDate,
    kid: wantedKid,
    alg: wantedAlg,
    usage: wantedUsage,
  }: KeyMatchOptions): boolean {
    if (allowRevoked !== true && this.isRevoked) return false

    if (clockTolerance !== Infinity) {
      // NaN (e.g. an invalid date) fails both checks
      const now = currentDate?.getTime() ?? Date.now()
      const tolerance = clockTolerance * 1e3
      const { exp, nbf } = this.jwk

      if (nbf != null && !(now >= nbf * 1e3 - tolerance)) return false
      if (exp != null && !(now < exp * 1e3 + tolerance)) return false
    }

    if (wantedKid != null) {
      const { kid } = this
      const matchesKid =
        typeof wantedKid === 'string'
          ? kid === wantedKid
          : kid != null && Array.isArray(wantedKid) && wantedKid.includes(kid)
      if (!matchesKid) return false
    }

    if (wantedAlg != null) {
      const algorithms: readonly string[] = this.algorithms
      const matchesAlg =
        typeof wantedAlg === 'string'
          ? algorithms.includes(wantedAlg)
          : Array.isArray(wantedAlg) &&
            wantedAlg.some((a) => algorithms.includes(a))
      if (!matchesAlg) return false
    }

    if (wantedUsage != null) {
      if (wantedUsage !== 'sign' && wantedUsage !== 'verify') return false

      // @NOTE Because this.jwk represents the private key (used to sign), its
      // public counterpart operation is allowed.
      const { keyOps } = this
      const matchesOps =
        keyOps == null ||
        keyOps.includes(wantedUsage) ||
        (wantedUsage === 'verify' && keyOps.includes('sign'))
      if (!matchesOps) return false

      // "use" describes a public key: "sign" is a private operation
      const { use } = this
      if (use != null && !(use === 'sig' && wantedUsage === 'verify')) {
        return false
      }

      // Only relevant when "key_ops" and "use" are undefined: signing requires
      // a private key.
      if (wantedUsage === 'sign' && !this.isPrivate) return false
    }

    return true
  }

  /**
   * Never private material.
   */
  toJSON(): Readonly<PublicJwk> | undefined {
    return this.publicJwk
  }

  [INSPECT](): string {
    const fields = [`kid: ${inspectValue(this.kid)}`]
    fields.push(`kty: ${inspectValue(this.jwk.kty)}`)
    if (this.crv !== undefined) fields.push(`crv: ${inspectValue(this.crv)}`)
    fields.push(`algorithms: ${inspectValue(this.algorithms)}`)
    fields.push(`private: ${this.isPrivate}`)
    return `${this.constructor.name} { ${fields.join(', ')} }`
  }

  /**
   * The JWK thumbprint (RFC 7638) of this key, base64url encoded.
   *
   * @throws {JwkError} if the digest fails
   */
  abstract deriveJwkThumbprint(hash?: JwsHashAlgorithm): Promise<string>

  /**
   * Create a signed JWT
   *
   * @throws {JwkError} if the key cannot sign with `header.alg`, or the header
   * does not fit the key
   * @throws {JwtCreateError} if signing fails
   */
  abstract createJwt(
    header: JwtSignHeader,
    payload: JwtPayload,
  ): Promise<SignedJwt>
}

/**
 * Copy of a value as JSON data: `toJSON()` applies, and `undefined` members are
 * dropped. Returns `undefined` for a value that is not JSON (e.g. a cyclic
 * one), for the validation that follows to reject.
 */
function jsonCopy(value: object): unknown {
  try {
    return JSON.parse(JSON.stringify(value))
  } catch {
    return undefined
  }
}

/**
 * Freezes a value in place, with every array and object it holds.
 */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    if (Array.isArray(value)) for (const item of value) deepFreeze(item)
    else for (const member of Object.values(value)) deepFreeze(member)
    Object.freeze(value)
  }
  return value
}

function inspectValue(value: unknown): string {
  return value === undefined ? 'undefined' : JSON.stringify(value)
}
