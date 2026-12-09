// Since we expose zod schemas, let's expose ZodError (under a generic name) so
// that dependents can catch schema parsing errors without requiring an explicit
// dependency on zod, or risking a conflict in case of mismatching zob versions.
export { ZodError as ValidationError } from 'zod'

// @NOTE Dependents re-export this module: helpers with no outside consumer stay
// module-internal, and base64url.js is exported by name.

export { base64urlDecode, base64urlEncode } from './base64url.js'
export * from './errors.js'
export * from './jkt.js'
export type { JwkPlatform } from './jwk-platform.js'
export * from './jwk.js'
export * from './jwks.js'
export * from './jws-algorithms.js'
export * from './jws-key.js'
export * from './jws-negotiation.js'
export {
  DEFAULT_MAX_JWS_LENGTH,
  type JwsHeader,
  type ParsedCompactJws,
} from './jws.js'
export * from './jwt-decode.js'
export {
  type EmbeddedJwkVerifyOptions,
  type JwksVerifyOptions,
  verifyJwtWithEmbeddedJwk,
  verifyJwtWithJwks,
} from './jwt-verify-untrusted.js'
export type {
  JwtAudienceCheck,
  JwtClaimsSet,
  JwtRegisteredClaims,
  JwtTypCheck,
  VerifyOptions,
  VerifyResult,
} from './jwt-verify.js'
export * from './jwt.js'
export * from './key.js'
export * from './keyset.js'
