import { randomBytes } from 'node:crypto'
import {
  JWS_ALGORITHM_INFO,
  type Jwk,
  JwkError,
  JwkUnsupportedError,
  type JwsAlgorithm,
  type JwsKey,
  base64urlEncode,
  isJwsAlgorithm,
} from '@atproto/jwk'
import { ALG_TABLE } from './algorithms.js'
import { isSupportedAlgorithm } from './capability.js'
import { NodeAsymmetricKey, NodeSecretKey } from './node-key.js'
import { generateKeyPairFor, onPool } from './util.js'

/**
 * Generates a key for the first algorithm of `algs` (in the caller's order)
 * that this runtime supports, on the libuv threadpool. The key is bound to
 * that algorithm ("alg"), except an Ed25519 key, which is usable under both
 * of its identifiers, "Ed25519" and "EdDSA" (RFC 9864). RSA keys have 2048
 * bits, and HMAC secrets are as long as the algorithm's hash.
 *
 * @throws {JwkUnsupportedError} if no algorithm of `algs` is supported
 * @throws {JwkError} if generating the key fails
 */
export async function generateKey(
  algs: Iterable<string>,
  options: { kid?: string } = {},
): Promise<JwsKey> {
  const alg = firstSupportedAlgorithm(algs)
  const { kid } = options
  try {
    const info = JWS_ALGORITHM_INFO[alg]
    if (info.family === 'hmac') {
      const secret = await onPool<Uint8Array>((callback) =>
        randomBytes(info.minSecretLength!, callback),
      )
      const k = base64urlEncode(secret)
      return new NodeSecretKey({ kty: 'oct', k, alg, kid } as Jwk)
    }

    const { privateKey, publicKey } = await generateKeyPairFor(ALG_TABLE[alg])
    const jwk = privateKey.export({ format: 'jwk' }) as Jwk
    // @NOTE Stored keys (e.g. DPoP keys) carry their "alg", but for Ed25519,
    // which would lose one of its two identifiers.
    return new NodeAsymmetricKey(
      { ...jwk, ...(info.family !== 'eddsa' && { alg }), kid } as Jwk,
      { privateKey, publicKey, generated: true },
    )
  } catch (cause) {
    if (cause instanceof JwkError) throw cause
    throw new JwkError('Unable to generate a key', { cause })
  }
}

function firstSupportedAlgorithm(algs: Iterable<string>): JwsAlgorithm {
  for (const alg of algs) {
    if (isJwsAlgorithm(alg) && isSupportedAlgorithm(alg)) return alg
  }
  throw new JwkUnsupportedError('None of the algorithms is supported')
}
