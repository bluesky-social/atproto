import {
  JwkError,
  JwkNotFoundError,
  JwsNoMatchingKeyError,
  JwsSignatureError,
  JwtCreateError,
} from './errors.js'
import { type JwksEntry, type PrivateJwk, hasKid } from './jwk.js'
import type { JwksPub } from './jwks.js'
import type { JwsAlgorithm } from './jws-algorithms.js'
import { JwsKey } from './jws-key.js'
import {
  type JwsAlgorithmSelection,
  type JwsKeyPurpose,
  negotiateJwsAlgorithm,
} from './jws-negotiation.js'
import {
  type VerifyOptions,
  type VerifyResult,
  parseJwtForVerification,
  verifyJwtPayload,
} from './jwt-verify.js'
import type { JwtHeader, JwtPayload, SignedJwt } from './jwt.js'
import type { JwtSignHeader, Key, KeyMatchOptions } from './key.js'
import { cachedGetter } from './util.js'

export type KeysetOptions = {
  /**
   * Orders the algorithms when signing without one given "alg". Defaults to
   * "long-term".
   */
  purpose?: JwsKeyPurpose
  /**
   * The number of keys tried to verify a token without "kid". Defaults to 4.
   */
  maxCandidates?: number
}

/**
 * The protected header of a JWT signed by a {@link Keyset}: "alg" may be one
 * algorithm, a list of allowed ones, or omitted (any, in the keyset's
 * {@link KeysetOptions.purpose purpose} order).
 */
export type KeysetSignHeader = Readonly<{
  alg?: string | readonly string[]
  kid?: string
  typ?: string
  [param: string]: unknown
}>

export type JwtPayloadGetter<P = JwtPayload> = (
  header: JwtHeader,
  key: Key,
) => P | PromiseLike<P>

const DEFAULT_MAX_CANDIDATES = 4

const extractPrivateJwk = (key: Key) => key.privateJwk
const extractPublicJwk = (key: Key) => key.publicJwk

export class Keyset implements Iterable<Key> {
  private readonly keys: readonly Key[]

  readonly purpose: JwsKeyPurpose
  readonly #maxCandidates: number

  /**
   * A keyset made from another one inherits its options, unless overridden.
   *
   * @throws {JwkError} if two keys have the same "kid"
   * @throws {Error} if an option is invalid
   */
  constructor(
    iterable: Iterable<Key | null | undefined | false>,
    options?: KeysetOptions,
  ) {
    const inherited = iterable instanceof Keyset ? iterable : undefined

    const purpose = options?.purpose ?? inherited?.purpose ?? 'long-term'
    if (purpose !== 'session' && purpose !== 'long-term') {
      throw new Error('Invalid keyset "purpose"')
    }

    const maxCandidates =
      options?.maxCandidates ??
      (inherited ? inherited.#maxCandidates : DEFAULT_MAX_CANDIDATES)
    if (!Number.isSafeInteger(maxCandidates) || maxCandidates < 1) {
      throw new Error('Keyset "maxCandidates" must be a positive integer')
    }

    const keys: Key[] = []

    const keyIds = new Set<string>()
    for (const key of iterable) {
      if (!key) continue

      keys.push(key)

      if (key.kid) {
        if (keyIds.has(key.kid)) throw new JwkError(`Duplicate key: ${key.kid}`)
        else keyIds.add(key.kid)
      }
    }

    this.keys = Object.freeze(keys)
    this.purpose = purpose
    this.#maxCandidates = maxCandidates
  }

  get size(): number {
    return this.keys.length
  }

  /**
   * The public keys that have a "kid".
   */
  @cachedGetter
  get publicJwks(): Readonly<{ keys: readonly JwksEntry[] }> {
    return Object.freeze({
      keys: Object.freeze(
        Array.from(this, extractPublicJwk).filter(
          (jwk): jwk is JwksEntry => jwk != null && hasKid(jwk),
        ),
      ),
    })
  }

  @cachedGetter
  get privateJwks(): Readonly<{ keys: readonly Readonly<PrivateJwk>[] }> {
    return Object.freeze({
      keys: Object.freeze(
        Array.from(this, extractPrivateJwk).filter((jwk) => jwk != null),
      ),
    })
  }

  has(kid: string): boolean {
    return this.keys.some((key) => key.kid === kid)
  }

  /**
   * @throws {JwkNotFoundError} if no key matches
   */
  get(options: KeyMatchOptions): Key {
    const key = this.find(options)
    if (key) return key

    throw new JwkNotFoundError(
      `Key not found ${options.kid ?? options.alg ?? options.usage ?? '<unknown>'}`,
    )
  }

  find(options: KeyMatchOptions): Key | undefined {
    for (const key of this.list(options)) {
      return key
    }

    return undefined
  }

  *list(options: KeyMatchOptions): Generator<Key, void, undefined> {
    for (const key of this) {
      if (key.matches(options)) {
        yield key
      }
    }
  }

  /**
   * Picks a signing key and algorithm with one negotiation across the matching
   * keys: the first algorithm in the keyset's purpose order (see
   * {@link negotiateJwsAlgorithm}) among those they support, then the first of
   * them, in keyset order, that supports it. `alg`, a string or a list, limits
   * the algorithms (and the keys) first.
   *
   * @throws {JwkNotFoundError} if no key and algorithm fit
   */
  findPrivateKey({
    kid,
    alg,
    usage,
    prefer,
    short,
    ...options
  }: KeyMatchOptions & { usage: 'sign' } & JwsAlgorithmSelection): {
    key: Key
    alg: JwsAlgorithm
  } {
    const candidates: Key[] = []
    const available = new Set<string>()
    for (const key of this.list({ ...options, kid, alg, usage })) {
      candidates.push(key)
      for (const keyAlg of key.algorithms) available.add(keyAlg)
    }

    const selected = negotiateJwsAlgorithm({
      purpose: this.purpose,
      available,
      // @NOTE a string is one algorithm, not a list of characters
      accepted: alg == null ? undefined : typeof alg === 'string' ? [alg] : alg,
      prefer,
      short,
    })

    if (selected !== undefined) {
      for (const key of candidates) {
        if (key.algorithms.includes(selected)) return { key, alg: selected }
      }
    }

    throw new JwkNotFoundError(
      `No private key found for ${kid || alg || usage}`,
    )
  }

  [Symbol.iterator](): IterableIterator<Key> {
    return this.keys.values()
  }

  /**
   * Signs a JWT with the key and algorithm {@link findPrivateKey} picks.
   * `selection` applies when `header.alg` is not one algorithm: e.g. `short`
   * for a token carried in an HTTP header.
   *
   * @throws {JwtCreateError} if no key fits (caused by a
   * {@link JwkNotFoundError}), or signing fails
   */
  async createJwt(
    { alg: sAlg, kid: sKid, ...header }: KeysetSignHeader,
    payload: JwtPayload | JwtPayloadGetter,
    selection?: JwsAlgorithmSelection,
  ): Promise<SignedJwt> {
    try {
      const { key, alg } = this.findPrivateKey({
        alg: sAlg,
        kid: sKid,
        usage: 'sign',
        allowRevoked: false, // For explicitness (default value is false)
        prefer: selection?.prefer,
        short: selection?.short,
      })
      const protectedHeader: JwtSignHeader = { ...header, alg, kid: key.kid }

      if (typeof payload === 'function') {
        payload = await payload(protectedHeader as JwtHeader, key)
      }

      return await key.createJwt(protectedHeader, payload)
    } catch (err) {
      throw err instanceof JwtCreateError
        ? err
        : new JwtCreateError(undefined, { cause: err })
    }
  }

  /**
   * Verifies a JWT signed by one of this keyset's {@link JwsKey}s that can
   * verify and is active (see {@link Key.matches}), without "kid" trying at
   * most `maxCandidates` of them. The token is parsed, and its claims
   * validated, once.
   *
   * @throws {Error} if an option is invalid, e.g. `clockTolerance: Infinity`
   * (use `ignoreExpiration`)
   * @throws {JwtVerifyError} if the token is invalid
   * @throws {JwkError} if the platform fails to verify with one of the keys
   */
  async verifyJwt<C extends string = never>(
    token: string,
    options: VerifyOptions<C> & Pick<KeyMatchOptions, 'allowRevoked'>,
  ): Promise<VerifyResult<C> & { key: JwsKey }> {
    const jws = parseJwtForVerification(token, options)
    const { kid, alg } = jws.header

    const candidates: JwsKey[] = []
    for (const key of this.keys) {
      if (!(key instanceof JwsKey)) continue
      if (
        !key.matches({
          kid,
          alg,
          usage: 'verify',
          allowRevoked: options.allowRevoked,
          // @NOTE finite (checked by parseJwtForVerification): "ignoreExpiration"
          // never disables the key's own "exp"
          clockTolerance: options.clockTolerance,
          currentDate: options.currentDate,
        })
      ) {
        continue
      }

      candidates.push(key)
      if (candidates.length >= this.#maxCandidates) break
    }

    if (candidates.length === 0) throw new JwsNoMatchingKeyError()

    for (const key of candidates) {
      // @NOTE A JwkError (platform failure with our own key) propagates
      if ((await key.verifyJws(jws)) === true) {
        return { ...verifyJwtPayload(jws, options), key }
      }
    }

    throw new JwsSignatureError()
  }

  toJSON(): JwksPub {
    // Make a copy to allow mutation of the result
    return structuredClone(this.publicJwks) as JwksPub
  }
}
