import { JWS_ALGORITHMS, JWS_ALGORITHM_INFO } from '@atproto/jwk'
import { describeJwsBackendConformance } from './_conformance.js'
import { testPlatform } from './_test-key.js'

// The harness itself, on the test-only node:crypto backend: every algorithm,
// ML-DSA from Node 24.7 on.
const [major, minor] = process.versions.node.split('.').map(Number)
const hasMlDsa = major > 24 || (major === 24 && minor >= 7)

describeJwsBackendConformance(
  'node:crypto test backend',
  testPlatform,
  JWS_ALGORITHMS.filter(
    (alg) => hasMlDsa || JWS_ALGORITHM_INFO[alg].family !== 'ml-dsa',
  ),
)
