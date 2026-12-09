import type { JwsAlgorithm } from '@atproto/jwk'

// The algorithms jwk-node supports on the running Node, written out rather
// than computed from its own probes: ML-DSA from Node 24.7 on.

const ALL_ALGORITHMS: readonly JwsAlgorithm[] = [
  'HS256',
  'HS384',
  'HS512',
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
  'ES256',
  'ES384',
  'ES512',
  'ES256K',
  'Ed25519',
  'EdDSA',
  'ML-DSA-44',
  'ML-DSA-65',
  'ML-DSA-87',
]

const [major, minor] = process.versions.node.split('.').map(Number)

export const EXPECTED_ALGORITHMS: readonly JwsAlgorithm[] =
  major > 24 || (major === 24 && minor >= 7)
    ? ALL_ALGORITHMS
    : ALL_ALGORITHMS.filter((alg) => !alg.startsWith('ML-DSA-'))
