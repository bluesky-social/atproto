import { jwkPlatform } from '@atproto/jwk-node'
import { describeJwsBackendConformance } from '../../jwk/tests/_conformance.js'
import { EXPECTED_ALGORITHMS } from './_expected-algorithms.js'

describeJwsBackendConformance('jwk-node', jwkPlatform, EXPECTED_ALGORITHMS)
