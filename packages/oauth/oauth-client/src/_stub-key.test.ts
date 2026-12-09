import {
  type Jwk,
  JwkError,
  type JwtPayload,
  type JwtSignHeader,
  Key,
  type SignedJwt,
  base64urlEncode,
} from '@atproto/jwk'

const encodeJson = (value: unknown) =>
  base64urlEncode(new TextEncoder().encode(JSON.stringify(value)))

/**
 * A key with no crypto backend (oauth-client has none): its JWTs carry a fake
 * signature, and decode with `decodeJwtUnverified`. Like a real key, it signs
 * only with one of its algorithms, and stamps its "kid".
 */
export class StubKey extends Key {
  constructor(jwk: Jwk | Record<string, unknown>) {
    super(jwk as Jwk)
  }

  async deriveJwkThumbprint(): Promise<string> {
    throw new Error('Not implemented')
  }

  async createJwt(
    header: JwtSignHeader,
    payload: JwtPayload,
  ): Promise<SignedJwt> {
    if (!this.isPrivate) throw new JwkError('A public key cannot sign')
    if (!this.algorithms.includes(header.alg)) {
      throw new JwkError(`Key cannot sign with ${header.alg}`)
    }
    const protectedHeader = this.kid ? { ...header, kid: this.kid } : header
    return `${encodeJson(protectedHeader)}.${encodeJson(payload)}.c2ln`
  }
}

/** `n` random bytes, base64url encoded (any value passes `jwkSchema`) */
export function randomMember(n: number): string {
  return base64urlEncode(crypto.getRandomValues(new Uint8Array(n)))
}

/** A private JWK, without "alg" (as jose 5 exports them) unless given */
export function ecJwk(
  crv: 'P-256' | 'secp256k1' = 'P-256',
  extra: Record<string, unknown> = {},
) {
  return {
    kty: 'EC',
    crv,
    x: randomMember(32),
    y: randomMember(32),
    d: randomMember(32),
    ...extra,
  }
}

/** A 2048 bit RSA private JWK, without "alg" unless given */
export function rsaJwk(extra: Record<string, unknown> = {}) {
  const n = crypto.getRandomValues(new Uint8Array(256))
  n[0] |= 0x80
  return {
    kty: 'RSA',
    n: base64urlEncode(n),
    e: 'AQAB',
    d: randomMember(256),
    p: randomMember(128),
    q: randomMember(128),
    dp: randomMember(128),
    dq: randomMember(128),
    qi: randomMember(128),
    ...extra,
  }
}

export function ed25519Jwk(extra: Record<string, unknown> = {}) {
  return {
    kty: 'OKP',
    crv: 'Ed25519',
    x: randomMember(32),
    d: randomMember(32),
    ...extra,
  }
}

export function mlDsa44Jwk(extra: Record<string, unknown> = {}) {
  return {
    kty: 'AKP',
    alg: 'ML-DSA-44',
    pub: randomMember(1312),
    priv: randomMember(32),
    ...extra,
  }
}
