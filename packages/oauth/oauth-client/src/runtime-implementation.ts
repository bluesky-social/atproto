import type { JwsAlgorithm, Key } from '@atproto/jwk'
import type { Awaitable } from './util.js'

export type { Key }

/**
 * Creates a DPoP key for the first algorithm of `algs` that it can: they are
 * the candidates, in the order of preference, never empty.
 */
export type RuntimeKeyFactory = (algs: JwsAlgorithm[]) => Key | PromiseLike<Key>

export type RuntimeRandomValues = (length: number) => Awaitable<Uint8Array>

export type DigestAlgorithm = { name: 'sha256' | 'sha384' | 'sha512' }
export type RuntimeDigest = (
  data: Uint8Array<ArrayBuffer>,
  alg: DigestAlgorithm,
) => Awaitable<Uint8Array>

export type RuntimeLock = <T>(
  name: string,
  fn: () => Awaitable<T>,
) => Awaitable<T>

export interface RuntimeImplementation {
  createKey: RuntimeKeyFactory
  /**
   * The JWS algorithms {@link createKey} can create keys for (e.g. the
   * `getSupportedAlgorithms` of `@atproto/jwk-node` or
   * `@atproto/jwk-webcrypto`). When omitted, every asymmetric algorithm is
   * assumed to be.
   */
  getSupportedAlgorithms?: () => Iterable<string>
  getRandomValues: RuntimeRandomValues
  digest: RuntimeDigest
  requestLock?: RuntimeLock
}
