import type { JwsAlgorithm } from '@atproto/jwk'
import { jwkPlatform } from '@atproto/jwk-webcrypto'
import { describeJwsBackendConformance } from '../../jwk/tests/_conformance.js'

// What WebCrypto supports on each Node version CI runs, written out rather than
// computed from the probes under test. Node 22 has no SubtleCrypto.supports():
// the static ponyfill list applies. Node 24.7+ has it, and ML-DSA.
const PONYFILL: readonly JwsAlgorithm[] = [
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
  'Ed25519',
  'EdDSA',
]
const WITH_ML_DSA: readonly JwsAlgorithm[] = [
  ...PONYFILL,
  'ML-DSA-44',
  'ML-DSA-65',
  'ML-DSA-87',
]

const [major, minor] = process.versions.node.split('.').map(Number)
const hasSupports = major > 24 || (major === 24 && minor >= 7)

describeJwsBackendConformance(
  '@atproto/jwk-webcrypto',
  jwkPlatform,
  hasSupports ? WITH_ML_DSA : PONYFILL,
)
