/**
 * The code of each concrete {@link JoseError} class. Codes are API: they reuse
 * jose's strings where the meaning matches, and logs may key on them.
 */
export type JoseErrorCode =
  | 'ERR_JWK_INVALID'
  | 'ERR_JWK_NOT_SUPPORTED'
  | 'ERR_JWK_NOT_FOUND'
  | 'ERR_JWT_CREATE'
  | 'ERR_JWS_INVALID'
  | 'ERR_JOSE_NOT_SUPPORTED'
  | 'ERR_JOSE_ALG_NOT_ALLOWED'
  | 'ERR_JWKS_NO_MATCHING_KEY'
  | 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED'
  | 'ERR_JWT_INVALID'
  | 'ERR_JWT_CLAIM_VALIDATION_FAILED'
  | 'ERR_JWT_EXPIRED'

/**
 * Base of every error thrown by this library. Its two abstract subclasses
 * partition it: {@link JwtVerifyError} (the token, or the peer key it names, is
 * at fault) and {@link JoseInternalError} (anything else).
 *
 * @note Messages never contain token or key values: platform errors, whose
 * messages may, are only ever kept as `cause`.
 */
export abstract class JoseError extends Error {
  abstract readonly code: JoseErrorCode
  override name = 'JoseError'
}

/**
 * Not the token's fault: own keys, configuration, platform failures or bugs. A
 * call site lets it propagate (as a server error).
 */
export abstract class JoseInternalError extends JoseError {
  override name = 'JoseInternalError'
}

/**
 * The token, or the peer key it names, is at fault. A call site maps it to its
 * protocol's client error, keeping it as `cause`.
 */
export abstract class JwtVerifyError extends JoseError {
  override name = 'JwtVerifyError'
}

/**
 * Invalid key material or parameters, an `alg` inconsistent with the key, or a
 * platform failure while importing a key or using it to verify or digest.
 */
export class JwkError extends JoseInternalError {
  override name = 'JwkError'
  override readonly code:
    'ERR_JWK_INVALID' | 'ERR_JWK_NOT_SUPPORTED' | 'ERR_JWK_NOT_FOUND' =
    'ERR_JWK_INVALID'

  constructor(message = 'Invalid JWK', options?: ErrorOptions) {
    super(message, options)
  }
}

/**
 * The key type, curve or algorithm is not available on this platform, or no
 * requested algorithm is when generating a key.
 */
export class JwkUnsupportedError extends JwkError {
  override name = 'JwkUnsupportedError'
  override readonly code = 'ERR_JWK_NOT_SUPPORTED'

  constructor(message = 'Unsupported JWK', options?: ErrorOptions) {
    super(message, options)
  }
}

export class JwkNotFoundError extends JwkError {
  override name = 'JwkNotFoundError'
  override readonly code = 'ERR_JWK_NOT_FOUND'

  constructor(message = 'Key not found', options?: ErrorOptions) {
    super(message, options)
  }
}

/**
 * Signing failed, or a payload's NumericDate claim is not one our own
 * validator would accept.
 */
export class JwtCreateError extends JoseInternalError {
  override name = 'JwtCreateError'
  override readonly code = 'ERR_JWT_CREATE'

  constructor(message = 'Unable to create JWT', options?: ErrorOptions) {
    super(message, options)
  }
}

/**
 * Malformed compact JWS (segments, header or signature encoding), a header
 * rejected by policy, or an invalid untrusted key.
 */
export class JwsInvalidError extends JwtVerifyError {
  override name = 'JwsInvalidError'
  override readonly code = 'ERR_JWS_INVALID'

  constructor(message = 'Invalid JWS', options?: ErrorOptions) {
    super(message, options)
  }
}

/**
 * Unknown or unavailable algorithm, or unrecognised critical header parameter.
 */
export class JwsUnsupportedError extends JwtVerifyError {
  override name = 'JwsUnsupportedError'
  override readonly code = 'ERR_JOSE_NOT_SUPPORTED'

  constructor(message = 'Unsupported JWS', options?: ErrorOptions) {
    super(message, options)
  }
}

export class JwsAlgorithmNotAllowedError extends JwtVerifyError {
  override name = 'JwsAlgorithmNotAllowedError'
  override readonly code = 'ERR_JOSE_ALG_NOT_ALLOWED'

  constructor(
    message = '"alg" (Algorithm) Header Parameter value not allowed',
    options?: ErrorOptions,
  ) {
    super(message, options)
  }
}

export class JwsNoMatchingKeyError extends JwtVerifyError {
  override name = 'JwsNoMatchingKeyError'
  override readonly code = 'ERR_JWKS_NO_MATCHING_KEY'

  constructor(
    message = 'no applicable key found in the JSON Web Key Set',
    options?: ErrorOptions,
  ) {
    super(message, options)
  }
}

export class JwsSignatureError extends JwtVerifyError {
  override name = 'JwsSignatureError'
  override readonly code = 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED'

  constructor(
    message = 'signature verification failed',
    options?: ErrorOptions,
  ) {
    super(message, options)
  }
}

/**
 * The payload is not a JSON object.
 */
export class JwtInvalidError extends JwtVerifyError {
  override name = 'JwtInvalidError'
  override readonly code = 'ERR_JWT_INVALID'

  constructor(message = 'Invalid JWT', options?: ErrorOptions) {
    super(message, options)
  }
}

export type JwtClaimErrorReason = 'missing' | 'invalid' | 'check_failed'

/**
 * A claim is missing, has an invalid value, or fails a check (including "nbf"
 * and a future "iat", as with jose).
 */
export class JwtClaimError extends JwtVerifyError {
  override name = 'JwtClaimError'
  override readonly code:
    'ERR_JWT_CLAIM_VALIDATION_FAILED' | 'ERR_JWT_EXPIRED' =
    'ERR_JWT_CLAIM_VALIDATION_FAILED'

  constructor(
    message: string,
    readonly claim: string,
    readonly reason: JwtClaimErrorReason,
    options?: ErrorOptions,
  ) {
    super(message, options)
  }
}

/**
 * The token is past its "exp", or its "iat" is older than the allowed token
 * age.
 */
export class JwtExpiredError extends JwtClaimError {
  override name = 'JwtExpiredError'
  override readonly code = 'ERR_JWT_EXPIRED'
}

export function isJoseError(err: unknown): err is JoseError {
  return err instanceof JoseError
}
