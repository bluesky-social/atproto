import type { JwkPlatform } from '@atproto/jwk'
import { getSupportedAlgorithms } from './capability.js'
import { digest } from './digest.js'
import { generateKey } from './generate-key.js'
import { importKey, importPublicJwk } from './import-key.js'

/**
 * This backend, for the untrusted-key verifiers of `@atproto/jwk`
 * (`verifyJwtWithEmbeddedJwk`, `verifyJwtWithJwks`).
 */
export const jwkPlatform: JwkPlatform = Object.freeze({
  importKey,
  importPublicJwk,
  generateKey,
  getSupportedAlgorithms,
  digest,
})
