import type { Jwk } from './jwk.js'
import type { JwsAlgorithm, JwsHashAlgorithm } from './jws-algorithms.js'
import type { JwsKey } from './jws-key.js'
import type { Awaitable } from './util.js'

/**
 * A crypto backend, implemented by each platform package: the keys it creates
 * are {@link JwsKey}s, and its digest backs the untrusted-key verifiers.
 */
export interface JwkPlatform {
  /**
   * @throws {JwkUnsupportedError} if the key type or algorithm is not
   * available on this platform
   * @throws {JwkError} if the key is invalid
   */
  importKey(
    input: Jwk | string /* JWK JSON */,
    options?: { kid?: string; alg?: JwsAlgorithm },
  ): Awaitable<JwsKey>

  /**
   * Public-only import of an untrusted key: rejects any JWK for which
   * `isPrivateJwk()` is true. A caller holding peer input re-wraps the
   * {@link JwkError} it throws as a {@link JwtVerifyError}.
   *
   * @throws {JwkUnsupportedError} if the key type or algorithm is not
   * available on this platform
   * @throws {JwkError} if the key is invalid
   */
  importPublicJwk(
    jwk: unknown,
    options?: { alg?: JwsAlgorithm },
  ): Awaitable<JwsKey>

  /**
   * Generates a key for the first algorithm of `algs` this platform supports.
   *
   * @throws {JwkUnsupportedError} if it supports none of them
   */
  generateKey(
    algs: Iterable<string>,
    options?: { kid?: string },
  ): Promise<JwsKey>

  /** Capability only, in registry order. */
  getSupportedAlgorithms(): readonly JwsAlgorithm[]

  /**
   * @throws {JwkError} if the digest fails
   */
  digest(hash: JwsHashAlgorithm, data: Uint8Array): Awaitable<Uint8Array>
}
