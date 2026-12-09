import {
  type JwsAlgorithm,
  isSymmetricJwsAlgorithm,
  sortJwsAlgorithms,
} from '@atproto/jwk'
import { getSupportedAlgorithms } from '@atproto/jwk-node'

let verifyAlgorithms: readonly JwsAlgorithm[] | undefined

/**
 * The JWS algorithms this server verifies, advertised and enforced alike for
 * DPoP proofs, client assertions, request objects and client attestations:
 * every asymmetric algorithm node:crypto supports on this runtime.
 *
 * Short algorithms come first (ES256 first), ML-DSA last: clients that pick
 * the first advertised algorithm they support pick one that fits in an HTTP
 * header.
 */
export function getVerifyAlgorithms(): readonly JwsAlgorithm[] {
  return (verifyAlgorithms ??= Object.freeze(
    sortJwsAlgorithms(
      getSupportedAlgorithms().filter((alg) => !isSymmetricJwsAlgorithm(alg)),
      'session',
      { short: 'prefer' },
    ),
  ))
}

/**
 * Upper bound on the length of a DPoP proof, which may be signed with ML-DSA
 * (an ML-DSA-87 proof is about 11.2 KB).
 */
export const DPOP_MAX_JWS_LENGTH = 16 * 1024
