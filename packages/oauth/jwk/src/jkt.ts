import { base64urlEncode } from './base64url.js'
import { JoseError, JwkError } from './errors.js'
import type { Jwk } from './jwk.js'
import type { JwsHashAlgorithm } from './jws-algorithms.js'
import type { Awaitable } from './util.js'

/**
 * The members a JWK thumbprint covers, in lexicographic order: the required
 * members of its key type (RFC 7638 §3.2), and `{alg, kty, pub}` for AKP (RFC
 * 9964 §6).
 *
 * @throws {JwkError} if the key type is unknown, or a member is missing
 */
export function extractJktComponents(
  jwk: Jwk,
): Readonly<Record<string, string>> {
  switch (jwk.kty) {
    case 'EC':
      return components({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y })
    case 'OKP':
      return components({ crv: jwk.crv, kty: jwk.kty, x: jwk.x })
    case 'RSA':
      return components({ e: jwk.e, kty: jwk.kty, n: jwk.n })
    case 'oct':
      return components({ k: jwk.k, kty: jwk.kty })
    case 'AKP':
      return components({ alg: jwk.alg, kty: jwk.kty, pub: jwk.pub })
    default:
      throw new JwkError('Unsupported "kty" (Key Type) parameter')
  }
}

function components(
  members: Record<string, unknown>,
): Readonly<Record<string, string>> {
  for (const value of Object.values(members)) {
    if (typeof value !== 'string' || value.length === 0) {
      throw new JwkError('Missing JWK member for the thumbprint')
    }
  }
  return Object.freeze(members as Record<string, string>)
}

const HASH_ALGORITHMS: ReadonlySet<string> = new Set<JwsHashAlgorithm>([
  'sha256',
  'sha384',
  'sha512',
])

/**
 * The JWK thumbprint (RFC 7638) of a key, base64url encoded: the one
 * implementation every key type and verifier uses, given the platform's
 * digest.
 *
 * @throws {JwkError} if the key has no thumbprint (see
 * {@link extractJktComponents}), or the digest fails
 */
export async function computeJwkThumbprint(
  jwk: Jwk,
  digest: (hash: JwsHashAlgorithm, data: Uint8Array) => Awaitable<Uint8Array>,
  hash: JwsHashAlgorithm = 'sha256',
): Promise<string> {
  if (!HASH_ALGORITHMS.has(hash)) {
    throw new JwkError('Unsupported thumbprint hash algorithm')
  }

  const input = encodeAscii(JSON.stringify(extractJktComponents(jwk)))

  let result: Uint8Array
  try {
    result = await digest(hash, input)
  } catch (cause) {
    if (cause instanceof JoseError) throw cause
    throw new JwkError('Unable to compute the JWK thumbprint', { cause })
  }
  if (!(result instanceof Uint8Array)) {
    throw new JwkError('Unable to compute the JWK thumbprint')
  }

  return base64urlEncode(result)
}

// @NOTE The members are canonical base64url and registered names, so ASCII:
// this avoids depending on TextEncoder.
function encodeAscii(value: string): Uint8Array {
  const bytes = new Uint8Array(value.length)
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code > 0x7e) throw new JwkError('Invalid JWK member for the thumbprint')
    bytes[i] = code
  }
  return bytes
}
