import {
  JWS_ALGORITHMS,
  type JwsAlgorithm,
  type Key,
  base64urlEncode,
  isJwsAlgorithm,
  isSymmetricJwsAlgorithm,
  sortJwsAlgorithms,
} from '@atproto/jwk'
import { DpopKeyUnsatisfiableError } from './errors/dpop-key-unsatisfiable-error.js'
import { requestLocalLock } from './lock.js'
import type {
  RuntimeImplementation,
  RuntimeLock,
} from './runtime-implementation.js'
import { formatList } from './util.js'

/**
 * The algorithms allowed for new DPoP keys when the app lists none: the
 * asymmetric session algorithms whose signatures fit in a header (the proof
 * travels in the `DPoP` header), ES256 first. ML-DSA is only ever used when the
 * app lists it.
 */
export const DEFAULT_DPOP_ALGORITHMS: readonly JwsAlgorithm[] = Object.freeze(
  sortJwsAlgorithms(JWS_ALGORITHMS, 'session', { short: 'require' }).filter(
    (alg) => !isSymmetricJwsAlgorithm(alg),
  ),
)

/**
 * Validates the `dpopAlgorithms` option, or returns the default.
 *
 * @throws {TypeError} if an algorithm is unknown or symmetric (a DPoP proof is
 * verified with the public key it carries), or if none is given
 */
export function resolveDpopAlgorithms(
  algs?: Iterable<string>,
): readonly JwsAlgorithm[] {
  if (algs === undefined) return DEFAULT_DPOP_ALGORITHMS

  const result = new Set<JwsAlgorithm>()
  for (const alg of algs) {
    if (!isJwsAlgorithm(alg) || isSymmetricJwsAlgorithm(alg)) {
      throw new TypeError(`"dpopAlgorithms" contains an invalid algorithm`)
    }
    result.add(alg)
  }

  if (!result.size) {
    throw new TypeError(`"dpopAlgorithms" must contain at least one algorithm`)
  }

  return Object.freeze(Array.from(result))
}

export class Runtime {
  readonly hasImplementationLock: boolean
  readonly usingLock: RuntimeLock

  constructor(protected implementation: RuntimeImplementation) {
    const { requestLock } = implementation

    this.hasImplementationLock = requestLock != null
    this.usingLock =
      requestLock?.bind(implementation) ||
      // Falling back to a local lock
      requestLocalLock
  }

  /**
   * Creates a DPoP key for a server accepting `serverAlgs`. The key factory
   * receives the algorithms of `dpopAlgorithms` that both the runtime supports
   * and the server accepts, in `dpopAlgorithms` order.
   *
   * @throws {DpopKeyUnsatisfiableError} if there is no such algorithm (before
   * calling the key factory)
   */
  public async generateKey(
    serverAlgs: Iterable<string>,
    dpopAlgorithms: readonly JwsAlgorithm[] = DEFAULT_DPOP_ALGORITHMS,
  ): Promise<Key> {
    const accepted = new Set(serverAlgs)
    const supported = this.implementation.getSupportedAlgorithms
      ? new Set(this.implementation.getSupportedAlgorithms())
      : undefined

    // At most one entry per known algorithm, whatever the server lists
    const candidates = sortJwsAlgorithms(
      dpopAlgorithms.filter(
        (alg) =>
          !isSymmetricJwsAlgorithm(alg) &&
          accepted.has(alg) &&
          (supported === undefined || supported.has(alg)),
      ),
      'session',
      // No "short": every candidate is listed in "prefer"
      { prefer: dpopAlgorithms },
    )

    if (!candidates.length) {
      // The client's own list is named in full (it holds known algorithms
      // only, once each, unless the caller skipped resolveDpopAlgorithms), the
      // server's list is cut short.
      const allowed = Array.from(new Set(dpopAlgorithms))
      throw new DpopKeyUnsatisfiableError(
        `None of the DPoP algorithms allowed by this client (${formatList(allowed, JWS_ALGORITHMS.length)}) is both supported by this runtime and accepted by the server (${formatList(Array.from(accepted))})`,
      )
    }

    return this.implementation.createKey(candidates)
  }

  public async sha256(text: string): Promise<string> {
    const bytes = new TextEncoder().encode(text)
    const digest = await this.implementation.digest(bytes, { name: 'sha256' })
    return base64urlEncode(digest)
  }

  public async generateNonce(length = 16): Promise<string> {
    const bytes = await this.implementation.getRandomValues(length)
    return base64urlEncode(bytes)
  }

  public async generatePKCE(byteLength?: number) {
    const verifier = await this.generateVerifier(byteLength)
    return {
      verifier,
      challenge: await this.sha256(verifier),
      method: 'S256' as const,
    }
  }

  /**
   * @see {@link https://datatracker.ietf.org/doc/html/rfc7636#section-4.1}
   * @note It is RECOMMENDED that the output of a suitable random number generator
   * be used to create a 32-octet sequence. The octet sequence is then
   * base64url-encoded to produce a 43-octet URL safe string to use as the code
   * verifier.
   */
  protected async generateVerifier(byteLength = 32) {
    if (byteLength < 32 || byteLength > 96) {
      throw new TypeError('Invalid code_verifier length')
    }
    const bytes = await this.implementation.getRandomValues(byteLength)
    return base64urlEncode(bytes)
  }
}
