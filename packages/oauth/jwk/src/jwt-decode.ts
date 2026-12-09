import { type JwsHeader, decodeJwsPayload, parseCompactJws } from './jws.js'

export type UnverifiedJwt = Readonly<{
  header: JwsHeader
  payload: Readonly<Record<string, unknown>>
}>

/**
 * Decodes a JWT **without verifying it**, for routing and logging only:
 * nothing it returns is authenticated. The syntax is checked strictly, as when
 * verifying (canonical base64url, strict UTF-8, JSON objects without duplicate
 * members), but no schema is applied: an out-of-range "exp", or a "cnf.jwk"
 * without "kid", decodes.
 *
 * @throws {JwsInvalidError | JwtInvalidError} if the token is malformed
 * @throws {Error} if `maxLength` is not a positive safe integer
 */
export function decodeJwtUnverified(
  token: string,
  options?: { maxLength?: number },
): UnverifiedJwt {
  const jws = parseCompactJws(token, options)
  return Object.freeze({ header: jws.header, payload: decodeJwsPayload(jws) })
}

/**
 * Decodes the protected header of a JWT **without verifying it** (see
 * {@link decodeJwtUnverified}). The whole token is checked as strictly, except
 * that its payload is not decoded.
 *
 * @throws {JwsInvalidError} if the token is malformed
 * @throws {Error} if `maxLength` is not a positive safe integer
 */
export function decodeJwtHeaderUnverified(
  token: string,
  options?: { maxLength?: number },
): JwsHeader {
  return parseCompactJws(token, options).header
}
