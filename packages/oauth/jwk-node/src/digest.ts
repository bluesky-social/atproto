import { hash as computeHash } from 'node:crypto'
import { JwkError, type JwsHashAlgorithm } from '@atproto/jwk'

/**
 * Synchronous SHA-2 digest (e.g. for a DPoP "ath"): unlike the asynchronous
 * digest of other backends, it never waits for the libuv threadpool.
 *
 * @throws {JwkError} if the digest fails
 */
export function digest(hash: JwsHashAlgorithm, data: Uint8Array): Uint8Array {
  if (hash !== 'sha256' && hash !== 'sha384' && hash !== 'sha512') {
    throw new JwkError('Unsupported hash algorithm')
  }
  try {
    return computeHash(hash, data, 'buffer')
  } catch (cause) {
    throw new JwkError('Unable to compute the digest', { cause })
  }
}
