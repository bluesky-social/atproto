import { jwkAlgorithms } from './alg.js'
import {
  type Jwk,
  type KeyUsage,
  PUBLIC_KEY_USAGE,
  type PrivateJwk,
  type PublicJwk,
  type PublicKeyUsage,
  hasSharedSecretJwk,
  isEncKeyUsage,
  isPrivateJwk,
  isPublicKeyUsage,
  isSigKeyUsage,
  jwkPubSchema,
  jwkSchema,
  pickPublicMembers,
} from './jwk.js'
import type { VerifyOptions, VerifyResult } from './jwt-verify.js'
import type { JwtHeader, JwtPayload, SignedJwt } from './jwt.js'
import { cachedGetter } from './util.js'

export type KeyMatchOptions = {
  usage?: KeyUsage
  kid?: string | string[]
  alg?: string | string[]
  allowRevoked?: boolean
  /**
   * Leeway, in seconds, when checking the key's "nbf" and "exp". `Infinity`
   * skips both checks.
   */
  clockTolerance?: number
  currentDate?: Date
}

export abstract class Key {
  /**
   * A validated, deeply frozen copy of the JWK the key was created with: the
   * cached getters (`isPrivate`, `publicJwk`, `algorithms`, …) must not
   * outlive a change to it, including to its `key_ops`.
   */
  readonly jwk: Readonly<Jwk>

  /**
   * @throws {ValidationError} if the JWK is not valid
   */
  constructor(jwk: Readonly<Jwk>) {
    this.jwk = deepFreeze(jwkSchema.parse(jsonCopy(jwk)))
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

  @cachedGetter
  get publicJwk(): Readonly<PublicJwk> | undefined {
    if (this.isSymetric) return undefined
    if (!this.isPrivate) return this.jwk as Readonly<PublicJwk>

    const jwk = pickPublicMembers(this.jwk)

    const validated = jwkPubSchema.safeParse({
      ...jwk,
      key_ops: buildPublicKeyOps(this.keyOps) ?? PUBLIC_KEY_USAGE,
    })

    // Fails when no public operation is left (e.g. for a private key that can
    // only "deriveBits"), as "key_ops" must not be empty.
    if (!validated.success) return undefined

    return deepFreeze(validated.data)
  }

  @cachedGetter
  get bareJwk(): Readonly<Jwk> | undefined {
    if (this.isSymetric) return undefined
    const { kty, crv, e, n, x, y } = this.jwk as any
    return Object.freeze(jwkSchema.parse({ crv, e, kty, n, x, y }))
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
   * The (forced) algorithm to use. If not provided, the key will be usable with
   * any of the algorithms in {@link algorithms}.
   *
   * @see {@link https://datatracker.ietf.org/doc/html/rfc7518#section-3.1 | "alg" (Algorithm) Header Parameter Values for JWS}
   */
  get alg() {
    return this.jwk.alg
  }

  get kid() {
    return this.jwk.kid
  }

  get crv() {
    return (this.jwk as { crv: undefined } | Extract<Jwk, { crv: unknown }>).crv
  }

  /**
   * All the algorithms that this key can be used with. If `alg` is provided,
   * this set will only contain that algorithm.
   */
  @cachedGetter
  get algorithms(): readonly string[] {
    return Object.freeze(Array.from(jwkAlgorithms(this.jwk)))
  }

  get isRevoked() {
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
      const now = currentDate?.getTime() ?? Date.now()
      const tolerance = clockTolerance * 1e3
      const { exp, nbf } = this.jwk

      if (nbf != null && !(now >= nbf * 1e3 - tolerance)) return false
      if (exp != null && !(now < exp * 1e3 + tolerance)) return false
    }

    if (wantedKid != null) {
      const matchesKid = Array.isArray(wantedKid)
        ? this.kid != null && wantedKid.includes(this.kid)
        : this.kid === wantedKid
      if (!matchesKid) return false
    }

    if (wantedAlg != null) {
      const matchesAlg = Array.isArray(wantedAlg)
        ? wantedAlg.some((a) => this.algorithms.includes(a))
        : this.algorithms.includes(wantedAlg)
      if (!matchesAlg) return false
    }

    if (wantedUsage != null) {
      const { keyOps } = this
      const matchesOps =
        keyOps == null ||
        keyOps.includes(wantedUsage) ||
        // @NOTE Because this.jwk represents the private key (typically used for
        // private operations), the public counterpart operations are allowed.
        (wantedUsage === 'verify' && keyOps.includes('sign')) ||
        (wantedUsage === 'encrypt' && keyOps.includes('decrypt')) ||
        (wantedUsage === 'wrapKey' && keyOps.includes('unwrapKey'))
      if (!matchesOps) return false

      // "use" describes a public key
      const { use } = this
      const matchesUse =
        use == null ||
        (((use === 'sig' && isSigKeyUsage(wantedUsage)) ||
          (use === 'enc' && isEncKeyUsage(wantedUsage))) &&
          isPublicKeyUsage(wantedUsage))
      if (!matchesUse) return false

      // @NOTE This is only relevant when "key_ops" and "use" are undefined.
      // This line also ensures that when "usage" is a private key usage
      // (e.g. "sign"), the key is indeed a private key.
      const matchesKeyType = this.isPrivate || isPublicKeyUsage(wantedUsage)
      if (!matchesKeyType) return false
    }

    return true
  }

  abstract deriveJwkThumbprint(
    digestAlgorithm?: 'sha256' | 'sha384' | 'sha512',
  ): Promise<string>

  /**
   * Create a signed JWT
   */
  abstract createJwt(header: JwtHeader, payload: JwtPayload): Promise<SignedJwt>

  /**
   * Verify the signature, headers and payload of a JWT
   *
   * @throws {JwtVerifyError} if the JWT is invalid
   */
  abstract verifyJwt<C extends string = never>(
    token: SignedJwt,
    options?: VerifyOptions<C>,
  ): Promise<VerifyResult<C>>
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

function buildPublicKeyOps(
  keyUsages?: readonly KeyUsage[],
): PublicKeyUsage[] | undefined {
  if (keyUsages == null) return undefined

  // https://datatracker.ietf.org/doc/html/rfc7517#section-4.3
  // > Duplicate key operation values MUST NOT be present in the array.
  const publicOps = new Set(keyUsages.filter(isPublicKeyUsage))

  // @NOTE Translating private key usage into public key usage
  if (keyUsages.includes('sign')) publicOps.add('verify')
  if (keyUsages.includes('decrypt')) publicOps.add('encrypt')
  if (keyUsages.includes('unwrapKey')) publicOps.add('wrapKey')

  return Array.from(publicOps)
}
