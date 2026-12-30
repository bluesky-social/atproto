import { describe, expect, expectTypeOf, test } from 'vitest'
import {
  type Jwk,
  type PublicJwk,
  isEncKeyUsage,
  isPrivateJwk,
  isPublicJwk,
  isSigKeyUsage,
  jwkPubSchema,
  jwkSchema,
  pickPublicMembers,
} from './jwk.js'

// Only the presence of each member matters, not its value.
const rsa = { kty: 'RSA', kid: 'rsa', n: 'n', e: 'AQAB' }
const ec = { kty: 'EC', kid: 'ec', crv: 'P-256', x: 'x', y: 'y' }
const okp = { kty: 'OKP', kid: 'okp', crv: 'Ed25519', x: 'x' }
const oct = { kty: 'oct', kid: 'oct' }
// ML-DSA (RFC 9964), which jwkSchema does not support yet
const akp = { kty: 'AKP', kid: 'akp', alg: 'ML-DSA-44', pub: 'pub' }

// Public keys of the types jwkSchema supports
const supportedPublicJwks = [
  { note: 'RSA', jwk: rsa },
  { note: 'EC', jwk: ec },
  { note: 'OKP', jwk: okp },
]
const publicJwks = [...supportedPublicJwks, { note: 'AKP', jwk: akp }]

// Each with the public JWK it derives from
const privateJwks = [
  { note: 'RSA with d', base: rsa, jwk: { ...rsa, d: 'd' } },
  { note: 'RSA with p', base: rsa, jwk: { ...rsa, p: 'p' } },
  { note: 'RSA with q', base: rsa, jwk: { ...rsa, q: 'q' } },
  { note: 'RSA with dp', base: rsa, jwk: { ...rsa, dp: 'dp' } },
  { note: 'RSA with dq', base: rsa, jwk: { ...rsa, dq: 'dq' } },
  { note: 'RSA with qi', base: rsa, jwk: { ...rsa, qi: 'qi' } },
  {
    note: 'RSA with oth',
    base: rsa,
    jwk: { ...rsa, oth: [{ r: 'r', d: 'd', t: 't' }] },
  },
  {
    note: 'RSA with every private member',
    base: rsa,
    jwk: { ...rsa, d: 'd', p: 'p', q: 'q', dp: 'dp', dq: 'dq', qi: 'qi' },
  },
  { note: 'EC with d', base: ec, jwk: { ...ec, d: 'd' } },
  { note: 'OKP with d', base: okp, jwk: { ...okp, d: 'd' } },
  { note: 'oct with k', base: oct, jwk: { ...oct, k: 'k' } },
  { note: 'AKP with priv', base: akp, jwk: { ...akp, priv: 'priv' } },
]

describe(isPrivateJwk, () => {
  test('an interface without an index signature', () => {
    interface EcJwk {
      kty: 'EC'
      crv: string
      x: string
      y: string
      d?: string
    }
    const jwk: EcJwk = { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'd' }
    expect(isPrivateJwk(jwk)).toBe(true)
    expect(isPublicJwk(jwk)).toBe(false)
  })

  test.each(privateJwks)('$note', ({ jwk }) => {
    expect(isPrivateJwk(jwk)).toBe(true)
  })

  test.each(publicJwks)('$note', ({ jwk }) => {
    expect(isPrivateJwk(jwk)).toBe(false)
  })
})

describe(isPublicJwk, () => {
  test('narrows out every private member', () => {
    const jwk = { ...rsa } as Jwk
    if (isPublicJwk(jwk)) {
      type Rsa = Extract<typeof jwk, { kty: 'RSA' }>
      expectTypeOf<Rsa['d']>().toEqualTypeOf<undefined>()
      expectTypeOf<Rsa['p']>().toEqualTypeOf<undefined>()
      expectTypeOf<Rsa['oth']>().toEqualTypeOf<undefined>()
      expectTypeOf<Extract<typeof jwk, { kty: 'oct' }>>().toBeNever()
    }
    expectTypeOf<
      Extract<PublicJwk, { kty: 'RSA' }>['qi']
    >().toEqualTypeOf<undefined>()
  })

  test('a null private member', () => {
    const jwk: { kty: string; p: string | null } = { kty: 'RSA', p: null }
    expect(isPublicJwk(jwk)).toBe(false)
    expect(isPrivateJwk(jwk)).toBe(true)
  })

  test.each(privateJwks)('$note', ({ jwk }) => {
    expect(isPublicJwk(jwk)).toBe(false)
  })

  test.each(publicJwks)('$note', ({ jwk }) => {
    expect(isPublicJwk(jwk)).toBe(true)
  })
})

describe('jwkPubSchema', () => {
  test.each(privateJwks)('rejects $note', ({ jwk }) => {
    expect(jwkPubSchema.safeParse(jwk).success).toBe(false)
  })

  test.each(supportedPublicJwks)('accepts $note', ({ jwk }) => {
    expect(jwkPubSchema.parse(jwk)).toEqual(jwk)
  })
})

describe(pickPublicMembers, () => {
  test.each(privateJwks)('$note', ({ jwk, base }) => {
    expect(pickPublicMembers(jwk)).toStrictEqual(base)
  })

  test.each(publicJwks)('$note', ({ jwk }) => {
    expect(pickPublicMembers(jwk)).toStrictEqual(jwk)
  })

  test('"use" and "key_ops"', () => {
    expect(
      pickPublicMembers({ ...ec, d: 'd', use: 'sig', key_ops: ['sign'] }),
    ).toStrictEqual(ec)
  })
})

const keyUsages = [
  { usage: 'sign', sig: true, enc: false },
  { usage: 'verify', sig: true, enc: false },
  { usage: 'encrypt', sig: false, enc: true },
  { usage: 'decrypt', sig: false, enc: true },
  { usage: 'wrapKey', sig: false, enc: true },
  { usage: 'unwrapKey', sig: false, enc: true },
  { usage: 'deriveKey', sig: false, enc: true },
  { usage: 'deriveBits', sig: false, enc: true },
] as const

describe(isSigKeyUsage, () => {
  test.each(keyUsages)('$usage', ({ usage, sig }) => {
    expect(isSigKeyUsage(usage)).toBe(sig)
  })
})

describe(isEncKeyUsage, () => {
  test.each(keyUsages)('$usage', ({ usage, enc }) => {
    expect(isEncKeyUsage(usage)).toBe(enc)
  })
})

describe('jwkSchema "use" and "key_ops"', () => {
  test.each([
    { use: 'sig', key_ops: ['verify'], valid: true },
    { use: 'enc', key_ops: ['encrypt', 'wrapKey'], valid: true },
    { use: 'sig', key_ops: ['encrypt'], valid: false },
    { use: 'enc', key_ops: ['verify'], valid: false },
    // "use" is only for public keys, and "key_ops" must then be public too
    { use: 'sig', key_ops: ['sign'], valid: false },
    { use: 'enc', key_ops: ['decrypt'], valid: false },
  ])('use $use with key_ops $key_ops', ({ use, key_ops, valid }) => {
    expect(jwkSchema.safeParse({ ...ec, use, key_ops }).success).toBe(valid)
  })
})
