import { assert, describe, expect, expectTypeOf, it, test } from 'vitest'
import { z } from 'zod'
import {
  b64u,
  ecP256,
  ecP384,
  ecP521,
  ecSecp256k1,
  ed25519,
  mlDsa44,
  mlDsa65,
  mlDsa87,
  oct as octKey,
  rsa2048,
  rsaModulus,
  rsaPrivateMembers,
} from './_jwk-fixtures.test.js'
import {
  type BareJwk,
  type Jwk,
  type JwksEntry,
  type PublicJwk,
  isEncKeyUsage,
  isPrivateJwk,
  isPublicJwk,
  isSigKeyUsage,
  jwkPrivateSchema,
  jwkSchema,
  jwksEntrySchema,
  pickPublicMembers,
  publicJwkSchema,
} from './jwk.js'
import { jwksPubSchema } from './jwks.js'

// Canonical public keys, valid for jwkSchema
const rsa = { ...rsa2048, kid: 'rsa' }
const ec = { ...ecP256, kid: 'ec' }
const okp = { ...ed25519, kid: 'okp' }
const akp = { ...mlDsa44, kid: 'akp' }
// Public members only: not a valid key
const oct = { kty: 'oct', kid: 'oct' }

const publicJwks = [
  { note: 'RSA', jwk: rsa },
  { note: 'EC', jwk: ec },
  { note: 'OKP', jwk: okp },
  { note: 'AKP', jwk: akp },
]

const d256 = rsaPrivateMembers.d
const half = rsaPrivateMembers.p

// Each with the public JWK it derives from. Only the presence of each member
// matters to isPrivateJwk, but the RSA keys with every private member, and
// the EC, OKP, oct and AKP keys, are valid for jwkSchema.
const privateJwks = [
  { note: 'RSA with d', base: rsa, jwk: { ...rsa, d: d256 } },
  { note: 'RSA with p', base: rsa, jwk: { ...rsa, p: half } },
  { note: 'RSA with q', base: rsa, jwk: { ...rsa, q: half } },
  { note: 'RSA with dp', base: rsa, jwk: { ...rsa, dp: half } },
  { note: 'RSA with dq', base: rsa, jwk: { ...rsa, dq: half } },
  { note: 'RSA with qi', base: rsa, jwk: { ...rsa, qi: half } },
  {
    note: 'RSA with oth',
    base: rsa,
    jwk: { ...rsa, oth: [{ r: half, d: half, t: half }] },
  },
  {
    note: 'RSA with every private member',
    base: rsa,
    jwk: { ...rsa, ...rsaPrivateMembers },
  },
  { note: 'EC with d', base: ec, jwk: { ...ec, d: b64u(32, 9) } },
  { note: 'OKP with d', base: okp, jwk: { ...okp, d: b64u(32, 9) } },
  { note: 'oct with k', base: oct, jwk: { ...oct, k: b64u(32, 9) } },
  { note: 'AKP with priv', base: akp, jwk: { ...akp, priv: b64u(32, 9) } },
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

// Private members a key type does not use, which zod would strip
const foreignPrivateMembers = [
  { note: 'EC with k', jwk: { ...ec, k: b64u(32) } },
  { note: 'EC with p', jwk: { ...ec, p: b64u(128) } },
  { note: 'EC with priv', jwk: { ...ec, priv: b64u(32) } },
  { note: 'OKP with qi', jwk: { ...okp, qi: b64u(128) } },
  { note: 'AKP with d', jwk: { ...akp, d: b64u(32) } },
  { note: 'RSA with priv', jwk: { ...rsa, priv: b64u(32) } },
  { note: 'EC with a null p', jwk: { ...ec, p: null } },
]

describe('publicJwkSchema', () => {
  test.each(privateJwks)('rejects $note', ({ jwk }) => {
    expect(publicJwkSchema.safeParse(jwk).success).toBe(false)
  })

  test.each(foreignPrivateMembers)('rejects $note', ({ jwk }) => {
    expect(publicJwkSchema.safeParse(jwk).success).toBe(false)
  })

  test.each(publicJwks)('accepts $note', ({ jwk }) => {
    expect(publicJwkSchema.parse(jwk)).toEqual(jwk)
  })

  test.each(publicJwks)('accepts $note without "kid"', ({ jwk }) => {
    const { kid, ...rest } = jwk
    expect(publicJwkSchema.parse(rest)).toEqual(rest)
  })

  it('strips unknown public members', () => {
    expect(publicJwkSchema.parse({ ...ec, n: rsa.n, foo: 'bar' })).toEqual(ec)
  })

  it('rejects private key usages', () => {
    expect(
      publicJwkSchema.safeParse({ ...ec, key_ops: ['verify', 'sign'] }).success,
    ).toBe(false)
  })

  test.each([
    { note: 'a string', value: 'ec' },
    { note: 'null', value: null },
    { note: 'an array', value: [ec] },
  ])('rejects $note', ({ value }) => {
    expect(publicJwkSchema.safeParse(value).success).toBe(false)
  })

  it('makes "kid" optional, and private members undefined', () => {
    expectTypeOf<PublicJwk['kid']>().toEqualTypeOf<string | undefined>()
    expectTypeOf<
      Extract<PublicJwk, { kty: 'RSA' }>['qi']
    >().toEqualTypeOf<undefined>()
    expectTypeOf<
      Extract<PublicJwk, { kty: 'AKP' }>['priv']
    >().toEqualTypeOf<undefined>()
    expectTypeOf<Extract<PublicJwk, { kty: 'oct' }>>().toBeNever()
  })
})

describe('jwksEntrySchema', () => {
  test.each(publicJwks)('accepts $note', ({ jwk }) => {
    expect(jwksEntrySchema.parse(jwk)).toEqual(jwk)
  })

  test.each(publicJwks)('rejects $note without "kid"', ({ jwk }) => {
    const { kid, ...rest } = jwk
    expect(jwksEntrySchema.safeParse(rest).success).toBe(false)
  })

  test.each(foreignPrivateMembers)('rejects $note', ({ jwk }) => {
    expect(jwksEntrySchema.safeParse(jwk).success).toBe(false)
  })

  it('requires "kid"', () => {
    expectTypeOf<JwksEntry['kid']>().toEqualTypeOf<string>()
  })
})

describe('jwksPubSchema', () => {
  test.each([...privateJwks, ...foreignPrivateMembers])(
    'drops $note',
    ({ jwk }) => {
      expect(jwksPubSchema.parse({ keys: [jwk, ec] })).toEqual({ keys: [ec] })
    },
  )
})

describe('jwkPrivateSchema', () => {
  test.each(privateJwks.filter(({ jwk }) => jwkSchema.safeParse(jwk).success))(
    'accepts $note',
    ({ jwk }) => {
      expect(jwkPrivateSchema.parse(jwk)).toEqual(jwk)
    },
  )

  test.each(publicJwks)('rejects $note', ({ jwk }) => {
    expect(jwkPrivateSchema.safeParse(jwk).success).toBe(false)
  })
})

describe('jwkSchema', () => {
  test.each([
    { note: 'EC P-256', jwk: ecP256 },
    { note: 'EC P-384', jwk: ecP384 },
    { note: 'EC P-521', jwk: ecP521 },
    { note: 'EC secp256k1', jwk: ecSecp256k1 },
    { note: 'EC P-256 private', jwk: { ...ecP256, d: b64u(32) } },
    { note: 'EC P-521 private', jwk: { ...ecP521, d: b64u(66) } },
    { note: 'EC with its "alg"', jwk: { ...ecP384, alg: 'ES384' } },
    { note: 'OKP', jwk: ed25519 },
    { note: 'OKP private', jwk: { ...ed25519, d: b64u(32) } },
    { note: 'OKP with "alg" EdDSA', jwk: { ...ed25519, alg: 'EdDSA' } },
    { note: 'OKP with "alg" Ed25519', jwk: { ...ed25519, alg: 'Ed25519' } },
    { note: 'RSA 2048', jwk: rsa2048 },
    { note: 'RSA 2049', jwk: { ...rsa2048, n: rsaModulus(2049) } },
    { note: 'RSA 4096', jwk: { ...rsa2048, n: rsaModulus(4096) } },
    { note: 'RSA private', jwk: { ...rsa2048, ...rsaPrivateMembers } },
    { note: 'oct', jwk: octKey },
    // The RFC 7518 §3.2 minimum is enforced when importing, not here
    { note: 'oct of 16 bytes', jwk: { kty: 'oct', k: b64u(16), alg: 'HS256' } },
    { note: 'oct of 1 byte', jwk: { kty: 'oct', k: b64u(1) } },
    { note: 'ML-DSA-44', jwk: mlDsa44 },
    { note: 'ML-DSA-65', jwk: mlDsa65 },
    { note: 'ML-DSA-87', jwk: mlDsa87 },
    { note: 'ML-DSA-44 private', jwk: { ...mlDsa44, priv: b64u(32) } },
  ])('accepts $note', ({ jwk }) => {
    expect(jwkSchema.parse(jwk)).toEqual(jwk)
  })

  test.each([
    // Canonical encoding (RFC 7515 §2) and exact lengths (RFC 7518 §6.2.1.2)
    { note: 'a padded member', jwk: { ...ecP256, x: `${ecP256.x}=` } },
    {
      note: 'the base64 alphabet',
      jwk: { ...ecP256, x: Buffer.alloc(32, 0xfb).toString('base64') },
    },
    {
      note: 'non-zero trailing bits',
      jwk: { ...ecP256, x: `${ecP256.x.slice(0, -1)}B` },
    },
    { note: 'whitespace', jwk: { ...ecP256, x: ` ${ecP256.x}` } },
    // indigo atcrypto dropped leading zero bytes from coordinates
    { note: 'a short coordinate', jwk: { ...ecP256, y: b64u(31) } },
    { note: 'a long coordinate', jwk: { ...ecP256, y: b64u(33) } },
    { note: 'a short private key', jwk: { ...ecP256, d: b64u(31) } },
    { note: 'P-384 with P-256 lengths', jwk: { ...ecP256, crv: 'P-384' } },
    { note: 'a P-521 coordinate of 65 bytes', jwk: { ...ecP521, x: b64u(65) } },
    { note: 'an empty member', jwk: { ...ed25519, x: '' } },
    { note: 'a short OKP key', jwk: { ...ed25519, x: b64u(31) } },
    { note: 'a padded "k"', jwk: { kty: 'oct', k: `${b64u(32)}=` } },
    { note: 'an empty "k"', jwk: { kty: 'oct', k: '' } },
    // "alg" consistent with "kty" and "crv"
    {
      note: 'EC with another curve\'s "alg"',
      jwk: { ...ecP256, alg: 'ES384' },
    },
    { note: 'EC P-256 with "alg" ES256K', jwk: { ...ecP256, alg: 'ES256K' } },
    { note: 'EC with an unknown curve', jwk: { ...ecP256, crv: 'P-192' } },
    { note: 'OKP Ed448', jwk: { kty: 'OKP', crv: 'Ed448', x: b64u(57) } },
    { note: 'OKP X25519', jwk: { ...ed25519, crv: 'X25519' } },
    { note: 'OKP with "alg" ES256', jwk: { ...ed25519, alg: 'ES256' } },
    // RSA: 2048 to 4096 bits, e = 65537, no multi-prime, complete CRT
    { note: 'RSA 2047', jwk: { ...rsa2048, n: rsaModulus(2047) } },
    { note: 'RSA 1024', jwk: { ...rsa2048, n: rsaModulus(1024) } },
    { note: 'RSA 4097', jwk: { ...rsa2048, n: rsaModulus(4097) } },
    {
      note: 'RSA with a leading zero byte',
      jwk: {
        ...rsa2048,
        n: Buffer.concat([
          Buffer.alloc(1),
          Buffer.from(rsa2048.n, 'base64url'),
        ]).toString('base64url'),
      },
    },
    { note: 'RSA with e = 3', jwk: { ...rsa2048, e: 'Aw' } },
    {
      note: 'RSA with e = 65537, not minimal',
      jwk: { ...rsa2048, e: 'AAEAAQ' },
    },
    { note: 'RSA with e = 65537 padded', jwk: { ...rsa2048, e: 'AQAB=' } },
    {
      note: 'RSA with "oth"',
      jwk: {
        ...rsa2048,
        ...rsaPrivateMembers,
        oth: [{ r: b64u(64), d: b64u(64), t: b64u(64) }],
      },
    },
    { note: 'RSA with d only', jwk: { ...rsa2048, d: rsaPrivateMembers.d } },
    {
      note: 'RSA without qi',
      jwk: { ...rsa2048, ...rsaPrivateMembers, qi: undefined },
    },
    {
      note: 'RSA with a long private member',
      jwk: { ...rsa2048, ...rsaPrivateMembers, d: b64u(513) },
    },
    // AKP (RFC 9964)
    { note: 'AKP without "alg"', jwk: { ...mlDsa44, alg: undefined } },
    {
      note: 'AKP with an unknown "alg"',
      jwk: { ...mlDsa44, alg: 'ML-DSA-99' },
    },
    {
      note: 'ML-DSA-44 with a ML-DSA-65 key',
      jwk: { ...mlDsa65, alg: 'ML-DSA-44' },
    },
    {
      note: 'ML-DSA-87 with a ML-DSA-65 key',
      jwk: { ...mlDsa65, alg: 'ML-DSA-87' },
    },
    { note: 'AKP with a short "pub"', jwk: { ...mlDsa44, pub: b64u(1311) } },
    { note: 'AKP with a 64 byte "priv"', jwk: { ...mlDsa44, priv: b64u(64) } },
    { note: 'AKP without "pub"', jwk: { ...mlDsa44, pub: undefined } },
    // Private members are never null
    { note: 'a null "d"', jwk: { ...ecP256, d: null } },
  ])('rejects $note', ({ jwk }) => {
    expect(jwkSchema.safeParse(jwk).success).toBe(false)
  })

  test.each([
    { note: 'an unknown key type', jwk: { kty: 'XYZ' }, path: ['kty'] },
    { note: 'no key type', jwk: { crv: 'P-256' }, path: ['kty'] },
    {
      note: 'an unknown curve',
      jwk: { ...ecP256, crv: 'P-192' },
      path: ['crv'],
    },
    {
      note: 'an unknown AKP "alg"',
      jwk: { ...mlDsa44, alg: 'X' },
      path: ['alg'],
    },
    {
      note: 'a short coordinate',
      jwk: { ...ecP256, x: b64u(31) },
      path: ['x'],
    },
    { note: 'a string', jwk: 'jwk', path: [] },
    { note: 'an array', jwk: [ecP256], path: [] },
  ])('reports $note', ({ jwk, path }) => {
    const result = jwkSchema.safeParse(jwk)
    assert(!result.success)
    expect(result.error.issues.map((issue) => issue.path)).toEqual([path])
  })

  it('reports nested paths', () => {
    const result = z
      .object({ jwk: jwkSchema })
      .safeParse({ jwk: { ...ecP256, y: b64u(33) } })
    assert(!result.success)
    expect(result.error.issues.map((issue) => issue.path)).toEqual([
      ['jwk', 'y'],
    ])
  })

  // RFC 7519 §2: any finite number, without range (only key selection reads
  // them)
  test.each([
    { note: 'a fractional value', value: 1700000000.5 },
    { note: 'a negative value', value: -1 },
    { note: 'a large value', value: 1e15 },
    { note: 'zero', value: 0 },
  ])('accepts $note as NumericDate', ({ value }) => {
    for (const jwk of [
      { ...ecP256, iat: value },
      { ...ecP256, nbf: value },
      { ...ecP256, exp: value },
      { ...ecP256, revoked: { revoked_at: value } },
    ]) {
      expect(jwkSchema.parse(jwk)).toEqual(jwk)
    }
  })

  test.each([
    { note: 'Infinity', value: Infinity },
    { note: '-Infinity', value: -Infinity },
    { note: 'NaN', value: NaN },
    { note: 'a string', value: '1700000000' },
    { note: 'null', value: null },
  ])('rejects $note as NumericDate', ({ value }) => {
    for (const jwk of [
      { ...ecP256, iat: value },
      { ...ecP256, nbf: value },
      { ...ecP256, exp: value },
      { ...ecP256, revoked: { revoked_at: value } },
    ]) {
      expect(jwkSchema.safeParse(jwk).success).toBe(false)
    }
  })

  it('types the AKP and OKP keys', () => {
    type Akp = Extract<Jwk, { kty: 'AKP' }>
    expectTypeOf<Akp['alg']>().toEqualTypeOf<
      'ML-DSA-44' | 'ML-DSA-65' | 'ML-DSA-87'
    >()
    expectTypeOf<Akp['pub']>().toEqualTypeOf<string>()
    expectTypeOf<Akp['priv']>().toEqualTypeOf<string | undefined>()
    type Okp = Extract<Jwk, { kty: 'OKP' }>
    expectTypeOf<Okp['alg']>().toEqualTypeOf<'Ed25519' | 'EdDSA' | undefined>()
    expectTypeOf<Okp['crv']>().toEqualTypeOf<'Ed25519'>()
  })
})

describe('BareJwk', () => {
  it('only has thumbprint members', () => {
    expectTypeOf<Extract<BareJwk, { kty: 'AKP' }>>().toEqualTypeOf<{
      kty: 'AKP'
      alg: 'ML-DSA-44' | 'ML-DSA-65' | 'ML-DSA-87'
      pub: string
    }>()
    expectTypeOf<Extract<BareJwk, { kty: 'OKP' }>>().toEqualTypeOf<{
      kty: 'OKP'
      crv: 'Ed25519'
      x: string
    }>()
    expectTypeOf<Extract<BareJwk, { kty: 'RSA' }>>().toEqualTypeOf<{
      kty: 'RSA'
      e: 'AQAB'
      n: string
    }>()
    expectTypeOf<keyof Extract<BareJwk, { kty: 'EC' }>>().toEqualTypeOf<
      'crv' | 'kty' | 'x' | 'y'
    >()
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
