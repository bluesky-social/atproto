// Canonical JWK members (RFC 7515 §2, exact lengths) for the colocated tests.
// Only the encoding matters: the values are not valid keys.

export function b64u(length: number, fill = 1): string {
  return Buffer.alloc(length, fill).toString('base64url')
}

/** An RSA modulus of exactly `bits` bits, with no leading zero byte. */
export function rsaModulus(bits: number): string {
  const bytes = Buffer.alloc(Math.ceil(bits / 8), 0xa5)
  // The first byte's highest set bit is the modulus' top bit
  const top = 1 << ((bits - 1) % 8)
  bytes[0] = top | (bytes[0] & (top - 1))
  return bytes.toString('base64url')
}

export const ecP256 = {
  kty: 'EC',
  crv: 'P-256',
  x: b64u(32, 1),
  y: b64u(32, 2),
} as const
export const ecP384 = {
  kty: 'EC',
  crv: 'P-384',
  x: b64u(48, 1),
  y: b64u(48, 2),
} as const
export const ecP521 = {
  kty: 'EC',
  crv: 'P-521',
  x: b64u(66, 1),
  y: b64u(66, 2),
} as const
export const ecSecp256k1 = {
  kty: 'EC',
  crv: 'secp256k1',
  x: b64u(32, 1),
  y: b64u(32, 2),
} as const
export const ed25519 = { kty: 'OKP', crv: 'Ed25519', x: b64u(32, 3) } as const
export const rsa2048 = { kty: 'RSA', n: rsaModulus(2048), e: 'AQAB' } as const
export const rsaPrivateMembers = {
  d: b64u(256, 4),
  p: b64u(128, 5),
  q: b64u(128, 6),
  dp: b64u(128, 7),
  dq: b64u(128, 8),
  qi: b64u(128, 9),
} as const
export const oct = { kty: 'oct', k: b64u(32, 10) } as const
export const mlDsa44 = {
  kty: 'AKP',
  alg: 'ML-DSA-44',
  pub: b64u(1312, 11),
} as const
export const mlDsa65 = {
  kty: 'AKP',
  alg: 'ML-DSA-65',
  pub: b64u(1952, 11),
} as const
export const mlDsa87 = {
  kty: 'AKP',
  alg: 'ML-DSA-87',
  pub: b64u(2592, 11),
} as const
