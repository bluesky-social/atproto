import { inspect } from 'node:util'
import { assert, describe, expect, it, test, vi } from 'vitest'
import {
  JWS_ALGORITHMS,
  JWS_ALGORITHM_INFO,
  JoseError,
  type Jwk,
  JwkError,
  JwkUnsupportedError,
  type JwsAlgorithm,
  JwsAlgorithmNotAllowedError,
  type JwsHeader,
  JwsInvalidError,
  JwsKey,
  JwsSignatureError,
  JwtCreateError,
  JwtExpiredError,
  ValidationError,
  base64urlDecode,
  decodeJwtHeaderUnverified,
  decodeJwtUnverified,
} from '@atproto/jwk'
import {
  DUMMY_KEY_TYPES,
  DummyKey,
  type DummyKeyType,
  NonBooleanKey,
  dummyJwk,
  signatureOf,
  thrown,
  withSignature,
} from './_dummy-key.js'
import rfc9964 from './vectors/rfc/rfc9964-appendix-a1.json' with { type: 'json' }

const NOW_S = Math.floor(Date.now() / 1e3)
const VERIFY = { typ: null, audience: null }
const claims = () => ({ exp: NOW_S + 60 })

const b64u = (length: number, fill = 1) =>
  Buffer.alloc(length, fill).toString('base64url')

describe('Key#jwk', () => {
  it('is a copy, unaffected by later changes to the JWK it was made from', () => {
    const jwk = dummyJwk('P-256', { kid: 'kid', key_ops: ['sign'] })
    const key = new DummyKey(jwk)
    expect(key.algorithms).toEqual(['ES256'])

    Object.assign(jwk, { kid: 'other', alg: 'ES384' })
    jwk.key_ops!.splice(0, 1, 'decrypt')

    expect(key.kid).toBe('kid')
    expect(key.alg).toBeUndefined()
    expect(key.keyOps).toEqual(['sign'])
    expect(key.algorithms).toEqual(['ES256'])
    expect(key.matches({ usage: 'sign' })).toBe(true)
    expect(key.matches({ usage: 'verify' })).toBe(true)
  })

  it('is JSON data', () => {
    const key = new DummyKey(
      dummyJwk('P-256', {
        kid: 'kid',
        ext: undefined,
        revoked: { revoked_at: 0, toJSON: () => ({ revoked_at: 1 }) },
      }),
    )
    expect(key.jwk).not.toHaveProperty('ext')
    expect(key.jwk.revoked).toStrictEqual({ revoked_at: 1 })
  })

  it('drops unknown members, including a "__proto__" one', () => {
    const json = JSON.stringify(dummyJwk()).slice(0, -1)
    const key = new DummyKey(
      JSON.parse(
        `${json},"foo":"bar","__proto__":{"revoked":{"revoked_at":0}}}`,
      ),
    )
    expect(key.jwk).toStrictEqual(dummyJwk())
    expect(Object.getPrototypeOf(key.jwk)).toBe(Object.prototype)
    expect(Object.hasOwn(key.jwk, '__proto__')).toBe(false)
    expect(key.isRevoked).toBe(false)
  })

  it('is not an own member of the key', () => {
    const key = new DummyKey(dummyJwk('P-256', { kid: 'kid' }))
    expect(Object.keys(key)).toEqual([])
    expect(Object.getOwnPropertyDescriptor(key, 'jwk')).toBeUndefined()
    expect({ ...key }).toEqual({})
  })

  test.each([
    { note: 'missing members', jwk: { kty: 'EC', crv: 'P-256' } },
    {
      note: 'a member that is not JSON',
      jwk: dummyJwk('P-256', { x: () => 'x' }),
    },
    { note: 'a member that is too short', jwk: dummyJwk('P-256', { x: 'x' }) },
    {
      note: 'a padded member',
      jwk: dummyJwk('P-256', { x: `${b64u(32)}=` }),
    },
    {
      note: 'non-zero trailing bits',
      // 32 bytes encode as 43 characters, whose last one holds 2 unused bits
      jwk: dummyJwk('P-256', { x: `${b64u(32).slice(0, -1)}B` }),
    },
    {
      note: 'an "alg" of another curve',
      jwk: dummyJwk('P-256', { alg: 'ES384' }),
    },
    { note: 'an Ed448 key', jwk: { kty: 'OKP', crv: 'Ed448', x: b64u(57) } },
    {
      note: 'a 1024 bit RSA modulus',
      jwk: dummyJwk('RSA', {
        n: Buffer.alloc(128, 0xff).toString('base64url'),
      }),
    },
    {
      note: 'an RSA exponent other than 65537',
      jwk: dummyJwk('RSA', { e: 'Aw' }),
    },
    { note: 'a multi-prime RSA key', jwk: dummyJwk('RSA', { oth: [] }) },
    {
      note: 'an incomplete RSA private key',
      jwk: dummyJwk('RSA', { qi: undefined }),
    },
    {
      note: 'an AKP key without "alg"',
      jwk: dummyJwk('ML-DSA-44', { alg: undefined }),
    },
    { note: '"use" on a private key', jwk: dummyJwk('P-256', { use: 'sig' }) },
    {
      note: 'a private "key_ops" on a public key',
      jwk: dummyJwk('P-256', { d: undefined, key_ops: ['sign'] }),
    },
  ])('rejects a JWK with $note', ({ jwk }) => {
    const err = thrown(() => new DummyKey(jwk as Jwk))
    assert(err instanceof JwkError)
    expect(err).not.toBeInstanceOf(ValidationError)
    expect(err.cause).toBeInstanceOf(ValidationError)
  })

  test.each([
    {
      note: 'a cycle',
      set: (jwk: Record<string, unknown>) => (jwk.self = jwk),
    },
    { note: 'a BigInt', set: (jwk: Record<string, unknown>) => (jwk.n = 1n) },
    {
      note: 'a toJSON() returning undefined',
      set: (jwk: Record<string, unknown>) => (jwk.toJSON = () => undefined),
    },
  ])('rejects a JWK that is not JSON, with $note', ({ set }) => {
    const jwk: Record<string, unknown> = { ...dummyJwk() }
    set(jwk)
    const err = thrown(() => new DummyKey(jwk as Jwk))
    assert(err instanceof JwkError)
    expect(err.cause).toBeInstanceOf(ValidationError)
  })

  test.each([
    {
      note: 'for encryption',
      jwk: dummyJwk('P-256', { d: undefined, use: 'enc' }),
    },
    {
      note: 'whose "key_ops" are private, without "sign"',
      jwk: dummyJwk('P-256', { key_ops: ['decrypt'] }),
    },
    {
      note: 'whose "key_ops" are public, without "verify"',
      jwk: dummyJwk('P-256', { d: undefined, key_ops: ['encrypt'] }),
    },
    {
      note: 'with a secret too short for any HMAC algorithm',
      jwk: { kty: 'oct', k: b64u(31) },
    },
  ])('rejects a key $note', ({ jwk }) => {
    const err = thrown(() => new DummyKey(jwk as Jwk))
    assert(err instanceof JwkError)
    expect(err).not.toBeInstanceOf(JwkUnsupportedError)
  })

  it('accepts a short secret bound to an HMAC algorithm', () => {
    // RFC 7518 §3.2's minimum is enforced by key importers
    const key = new DummyKey({ kty: 'oct', alg: 'HS256', k: b64u(16) })
    expect(key.algorithms).toEqual(['HS256'])
  })

  it('is deeply frozen', () => {
    const key = new DummyKey(
      dummyJwk('P-256', { key_ops: ['sign'], revoked: { revoked_at: 0 } }),
    )
    expect(Object.isFrozen(key.jwk)).toBe(true)
    expect(Object.isFrozen(key.jwk.key_ops)).toBe(true)
    expect(Object.isFrozen(key.jwk.revoked)).toBe(true)
    expect(() => (key.jwk.key_ops as string[]).push('decrypt')).toThrow(
      TypeError,
    )
  })
})

const PRIVATE_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k', 'priv']
const ASYMMETRIC_TYPES: DummyKeyType[] = [
  'P-256',
  'P-384',
  'P-521',
  'secp256k1',
  'Ed25519',
  'RSA',
  'ML-DSA-44',
  'ML-DSA-65',
  'ML-DSA-87',
]

describe('Key#publicJwk', () => {
  it('is deeply frozen', () => {
    const jwk = dummyJwk('P-256', { kid: 'kid', key_ops: ['sign'] })
    const key = new DummyKey(jwk)
    const { publicJwk } = key
    expect(publicJwk).toStrictEqual({
      kty: 'EC',
      crv: 'P-256',
      x: (jwk as { x: string }).x,
      y: (jwk as { y: string }).y,
      kid: 'kid',
      key_ops: ['verify'],
    })
    expect(Object.isFrozen(publicJwk)).toBe(true)
    expect(Object.isFrozen(publicJwk!.key_ops)).toBe(true)
    expect(key.publicJwk).toBe(publicJwk)
  })

  test.each(ASYMMETRIC_TYPES)(
    'publishes only the public members of a %s key',
    (type) => {
      const key = new DummyKey(dummyJwk(type, { kid: 'kid' }))
      expect(key.publicJwk).toStrictEqual({
        ...key.bareJwk,
        kid: 'kid',
        key_ops: ['verify'],
      })
      for (const name of PRIVATE_MEMBERS) {
        expect(key.publicJwk).not.toHaveProperty(name)
      }
    },
  )

  // @NOTE "encrypt" or "wrapKey" would make the key unusable to relying
  // parties importing it through WebCrypto (see jose-differential.test.ts)
  test.each([
    { note: 'no "key_ops"', key_ops: undefined },
    { note: '"key_ops" sign', key_ops: ['sign'] },
    { note: '"key_ops" verify', key_ops: ['verify'] },
    { note: '"key_ops" sign and verify', key_ops: ['sign', 'verify'] },
    { note: '"key_ops" sign and decrypt', key_ops: ['sign', 'decrypt'] },
    {
      note: '"key_ops" sign, unwrapKey and deriveBits',
      key_ops: ['sign', 'unwrapKey', 'deriveBits'],
    },
    { note: '"key_ops" verify and encrypt', key_ops: ['verify', 'encrypt'] },
  ])(
    'publishes "key_ops" verify alone for a private key with $note',
    ({ key_ops }) => {
      const key = new DummyKey(dummyJwk('P-256', { kid: 'kid', key_ops }))
      expect(key.publicJwk?.key_ops).toEqual(['verify'])
      expect(key.toJSON()).toBe(key.publicJwk)
    },
  )

  it('keeps the "key_ops" of a public key', () => {
    const key = new DummyKey(
      dummyJwk('P-256', { d: undefined, key_ops: ['verify', 'encrypt'] }),
    )
    expect(key.publicJwk?.key_ops).toEqual(['verify', 'encrypt'])
  })

  it('is defined for a key without "kid"', () => {
    const key = new DummyKey(dummyJwk('P-256', { key_ops: ['sign'] }))
    expect(key.publicJwk).toStrictEqual({ ...key.bareJwk, key_ops: ['verify'] })
  })

  it('is the JWK of a public key', () => {
    const key = new DummyKey(dummyJwk('P-256', { d: undefined }))
    expect(key.publicJwk).toBe(key.jwk)
  })

  it('is undefined for a secret key', () => {
    expect(new DummyKey(dummyJwk('oct')).publicJwk).toBeUndefined()
  })
})

describe('Key#bareJwk', () => {
  test.each([
    { type: 'P-256', members: ['crv', 'kty', 'x', 'y'] },
    { type: 'secp256k1', members: ['crv', 'kty', 'x', 'y'] },
    { type: 'Ed25519', members: ['crv', 'kty', 'x'] },
    { type: 'RSA', members: ['e', 'kty', 'n'] },
    { type: 'ML-DSA-65', members: ['alg', 'kty', 'pub'] },
  ] as const)(
    'holds the thumbprint members of a $type key',
    ({ type, members }) => {
      const jwk = dummyJwk(type, { kid: 'kid', key_ops: ['sign'] })
      const { bareJwk } = new DummyKey(jwk)
      assert(bareJwk)
      expect(Object.keys(bareJwk)).toEqual(members)
      for (const name of members) {
        expect(bareJwk).toHaveProperty(
          name,
          (jwk as Record<string, unknown>)[name],
        )
      }
      expect(Object.isFrozen(bareJwk)).toBe(true)
    },
  )

  it('is undefined for a secret key', () => {
    expect(new DummyKey(dummyJwk('oct')).bareJwk).toBeUndefined()
  })
})

describe('Key#algorithms', () => {
  test.each([
    { note: 'a P-256 key', jwk: dummyJwk('P-256'), algorithms: ['ES256'] },
    { note: 'a P-384 key', jwk: dummyJwk('P-384'), algorithms: ['ES384'] },
    { note: 'a P-521 key', jwk: dummyJwk('P-521'), algorithms: ['ES512'] },
    {
      note: 'a secp256k1 key',
      jwk: dummyJwk('secp256k1'),
      algorithms: ['ES256K'],
    },
    {
      note: 'an alg-less Ed25519 key',
      jwk: dummyJwk('Ed25519'),
      algorithms: ['Ed25519', 'EdDSA'],
    },
    {
      note: 'an Ed25519 key bound to "EdDSA"',
      jwk: dummyJwk('Ed25519', { alg: 'EdDSA' }),
      algorithms: ['EdDSA'],
    },
    {
      note: 'an Ed25519 key bound to "Ed25519"',
      jwk: dummyJwk('Ed25519', { alg: 'Ed25519' }),
      algorithms: ['Ed25519'],
    },
    {
      note: 'an alg-less RSA key',
      jwk: dummyJwk('RSA'),
      algorithms: ['PS256', 'PS384', 'PS512', 'RS256', 'RS384', 'RS512'],
    },
    {
      note: 'an RSA key bound to "RS256"',
      jwk: dummyJwk('RSA', { alg: 'RS256' }),
      algorithms: ['RS256'],
    },
    {
      note: 'a 32-byte secret',
      jwk: { kty: 'oct', k: b64u(32) },
      algorithms: ['HS256'],
    },
    {
      note: 'a 48-byte secret',
      jwk: { kty: 'oct', k: b64u(48) },
      algorithms: ['HS256', 'HS384'],
    },
    {
      note: 'a 64-byte secret',
      jwk: { kty: 'oct', k: b64u(64) },
      algorithms: ['HS256', 'HS384', 'HS512'],
    },
    {
      note: 'an ML-DSA-44 key',
      jwk: dummyJwk('ML-DSA-44'),
      algorithms: ['ML-DSA-44'],
    },
  ])('of $note', ({ jwk, algorithms }) => {
    const key = new DummyKey(jwk as Jwk)
    expect(key.algorithms).toEqual(algorithms)
    expect(key.alg).toBe((jwk as { alg?: string }).alg)
  })
})

describe('Key#toJSON and inspection', () => {
  test.each([...ASYMMETRIC_TYPES, 'oct' as const])(
    'never show the private members of a %s key',
    (type) => {
      const jwk = dummyJwk(type, { kid: 'kid' }) as Record<string, unknown>
      const key = new DummyKey(jwk as Jwk)
      const secrets = PRIVATE_MEMBERS.flatMap((name) =>
        typeof jwk[name] === 'string' ? [jwk[name]] : [],
      )
      expect(secrets).not.toEqual([])

      const json = JSON.stringify(key) ?? ''
      const inspected = [
        inspect(key),
        inspect({ nested: [key] }, { depth: Infinity }),
        inspect(key, { showHidden: true }),
      ]
      for (const secret of secrets) {
        expect(json).not.toContain(secret)
        for (const text of inspected) expect(text).not.toContain(secret)
      }
    },
  )

  it('serializes a key as its public JWK', () => {
    const key = new DummyKey(dummyJwk('P-256', { kid: 'kid' }))
    expect(key.toJSON()).toBe(key.publicJwk)
    expect(JSON.parse(JSON.stringify(key))).toEqual(key.publicJwk)
  })

  it('serializes a secret key as nothing', () => {
    const key = new DummyKey(dummyJwk('oct'))
    expect(key.toJSON()).toBeUndefined()
    expect(JSON.stringify(key)).toBeUndefined()
    expect(JSON.stringify({ key })).toBe('{}')
  })

  it('inspects a key as a summary', () => {
    expect(inspect(new DummyKey(dummyJwk('P-256', { kid: 'k' })))).toBe(
      'DummyKey { kid: "k", kty: "EC", crv: "P-256", algorithms: ["ES256"], private: true }',
    )
    expect(inspect(new DummyKey(dummyJwk('ML-DSA-44')))).toBe(
      'DummyKey { kid: undefined, kty: "AKP", algorithms: ["ML-DSA-44"], private: true }',
    )
    expect(
      inspect(new DummyKey(dummyJwk('Ed25519', { kid: 'k', d: undefined }))),
    ).toBe(
      'DummyKey { kid: "k", kty: "OKP", crv: "Ed25519", algorithms: ["Ed25519","EdDSA"], private: false }',
    )
  })
})

describe('Key#matches', () => {
  const NOW = new Date('2026-01-01T00:00:00Z')
  const NOW_S = NOW.getTime() / 1e3

  const key = (extra: Record<string, unknown> = {}) =>
    new DummyKey(dummyJwk('P-256', { kid: 'kid', ...extra }))

  // clockTolerance is in seconds, like jose's
  test.each([
    { note: 'without "nbf" or "exp"', jwk: {}, opts: {}, matches: true },
    {
      note: 'revoked',
      jwk: { revoked: { revoked_at: NOW_S } },
      opts: {},
      matches: false,
    },
    {
      note: 'revoked, with allowRevoked',
      jwk: { revoked: { revoked_at: NOW_S } },
      opts: { allowRevoked: true },
      matches: true,
    },
    {
      note: 'before "nbf"',
      jwk: { nbf: NOW_S + 10 },
      opts: {},
      matches: false,
    },
    { note: 'at "nbf"', jwk: { nbf: NOW_S }, opts: {}, matches: true },
    {
      note: '10s before "nbf", with a 10s tolerance',
      jwk: { nbf: NOW_S + 10 },
      opts: { clockTolerance: 10 },
      matches: true,
    },
    {
      note: '10s before "nbf", with a 9s tolerance',
      jwk: { nbf: NOW_S + 10 },
      opts: { clockTolerance: 9 },
      matches: false,
    },
    { note: 'before "exp"', jwk: { exp: NOW_S + 1 }, opts: {}, matches: true },
    { note: 'at "exp"', jwk: { exp: NOW_S }, opts: {}, matches: false },
    {
      note: '10s after "exp", with an 11s tolerance',
      jwk: { exp: NOW_S - 10 },
      opts: { clockTolerance: 11 },
      matches: true,
    },
    {
      note: '10s after "exp", with a 10s tolerance',
      jwk: { exp: NOW_S - 10 },
      opts: { clockTolerance: 10 },
      matches: false,
    },
    {
      note: 'outside "nbf" and "exp", with an infinite tolerance',
      jwk: { nbf: NOW_S + 1e6, exp: NOW_S - 1e6 },
      opts: { clockTolerance: Infinity },
      matches: true,
    },
    {
      note: 'with a fractional "exp", 1ms before it',
      jwk: { exp: NOW_S + 0.001 },
      opts: {},
      matches: true,
    },
  ])('a key $note', ({ jwk, opts, matches }) => {
    expect(key(jwk).matches({ ...opts, currentDate: NOW })).toBe(matches)
  })

  it('checks "nbf" and "exp" against the current date by default', () => {
    const now = Math.floor(Date.now() / 1e3)
    expect(key({ exp: now + 60 }).matches({})).toBe(true)
    expect(key({ exp: now - 60 }).matches({})).toBe(false)
    expect(key({ nbf: now + 60 }).matches({})).toBe(false)
  })

  it('never matches at an invalid date', () => {
    const date = new Date(NaN)
    expect(key({ exp: NOW_S + 60 }).matches({ currentDate: date })).toBe(false)
    expect(key({ nbf: NOW_S - 60 }).matches({ currentDate: date })).toBe(false)
  })

  test.each([
    { kid: 'kid', matches: true },
    { kid: 'other', matches: false },
    { kid: ['other', 'kid'], matches: true },
    { kid: ['other'], matches: false },
  ])('kid $kid', ({ kid, matches }) => {
    expect(key().matches({ kid })).toBe(matches)
  })

  it('never matches a list of kids without a kid', () => {
    const anonymous = new DummyKey(dummyJwk())
    expect(anonymous.kid).toBeUndefined()
    expect(anonymous.matches({ kid: ['kid'] })).toBe(false)
  })

  test.each([
    { alg: 'ES256', matches: true },
    { alg: 'RS256', matches: false },
    { alg: ['RS256', 'ES256'], matches: true },
    { alg: ['RS256'], matches: false },
  ])('alg $alg', ({ alg, matches }) => {
    expect(key().matches({ alg })).toBe(matches)
  })

  it('matches an alg-less Ed25519 key under both of its identifiers', () => {
    const ed25519 = new DummyKey(dummyJwk('Ed25519'))
    expect(ed25519.matches({ alg: 'Ed25519' })).toBe(true)
    expect(ed25519.matches({ alg: 'EdDSA' })).toBe(true)
    const bound = new DummyKey(dummyJwk('Ed25519', { alg: 'Ed25519' }))
    expect(bound.matches({ alg: 'EdDSA' })).toBe(false)
  })

  test.each([
    // A private key without "key_ops" allows signing and verifying
    { note: 'private', jwk: {}, usage: 'sign', matches: true },
    { note: 'private', jwk: {}, usage: 'verify', matches: true },
    // ...a private key with "key_ops" only its operations and their
    // public counterparts
    {
      note: 'private, to sign',
      jwk: { key_ops: ['sign'] },
      usage: 'sign',
      matches: true,
    },
    {
      note: 'private, to sign',
      jwk: { key_ops: ['sign'] },
      usage: 'verify',
      matches: true,
    },
    {
      note: 'private, to verify',
      jwk: { key_ops: ['verify'] },
      usage: 'sign',
      matches: false,
    },
    // ...and a public key only public operations, consistent with "use"
    { note: 'public', jwk: { d: undefined }, usage: 'verify', matches: true },
    { note: 'public', jwk: { d: undefined }, usage: 'sign', matches: false },
    {
      note: 'public, for "sig"',
      jwk: { d: undefined, use: 'sig' },
      usage: 'verify',
      matches: true,
    },
    {
      note: 'public, for "sig"',
      jwk: { d: undefined, use: 'sig' },
      usage: 'sign',
      matches: false,
    },
    {
      note: 'public, to verify',
      jwk: { d: undefined, key_ops: ['verify'] },
      usage: 'verify',
      matches: true,
    },
  ] as const)('$note key, usage $usage', ({ jwk, usage, matches }) => {
    expect(key(jwk).matches({ usage })).toBe(matches)
  })

  // Not expressible in TypeScript: untyped callers could pass them
  test.each([
    { note: 'usage "encrypt"', options: { usage: 'encrypt' } },
    { note: 'usage "decrypt"', options: { usage: 'decrypt' } },
    { note: 'usage "deriveBits"', options: { usage: 'deriveBits' } },
    { note: 'a numeric kid', options: { kid: 1 } },
    { note: 'an object alg', options: { alg: { length: 1 } } },
  ])('never matches $note', ({ options }) => {
    expect(key().matches(options as never)).toBe(false)
    expect(key({ d: undefined }).matches(options as never)).toBe(false)
  })
})

describe(JwsKey, () => {
  // Every key that can sign with `alg`, a secret bound to it
  const keyFor = (alg: JwsAlgorithm, kid = 'kid') => {
    const type = DUMMY_KEY_TYPES[alg]
    return new DummyKey(dummyJwk(type, type === 'oct' ? { kid, alg } : { kid }))
  }

  describe('createJwt', () => {
    test.each(JWS_ALGORITHMS)('signs and verifies with %s', async (alg) => {
      const key = keyFor(alg)
      const token = await key.createJwt({ alg }, claims())

      expect(decodeJwtHeaderUnverified(token)).toEqual({ alg, kid: 'kid' })
      expect(signatureOf(token)).toHaveLength(
        JWS_ALGORITHM_INFO[alg].signatureLength ?? 256,
      )

      const result = await key.verifyJwt(token, VERIFY)
      expect(result.protectedHeader).toEqual({ alg, kid: 'kid' })
      expect(result.payload).toEqual(claims())
      expect(result.acceptableUntil).toBe(NOW_S + 60)

      if (key.publicJwk) {
        const publicKey = new DummyKey(key.publicJwk)
        await expect(publicKey.verifyJwt(token, VERIFY)).resolves.toBeDefined()
      }
    })

    it('stamps the key\'s "kid", and keeps the other header parameters', async () => {
      const key = new DummyKey(dummyJwk('P-256', { kid: 'kid' }))
      const token = await key.createJwt(
        { alg: 'ES256', typ: 'dpop+jwt', jwk: key.bareJwk, custom: [1] },
        claims(),
      )
      expect(decodeJwtHeaderUnverified(token)).toEqual({
        alg: 'ES256',
        typ: 'dpop+jwt',
        jwk: key.bareJwk,
        custom: [1],
        kid: 'kid',
      })
    })

    it('accepts the key\'s own "kid"', async () => {
      const key = new DummyKey(dummyJwk('P-256', { kid: 'kid' }))
      const token = await key.createJwt({ alg: 'ES256', kid: 'kid' }, claims())
      expect(decodeJwtHeaderUnverified(token).kid).toBe('kid')
    })

    it('sets no "kid" for a key without one', async () => {
      const key = new DummyKey(dummyJwk('P-256'))
      const token = await key.createJwt({ alg: 'ES256' }, claims())
      expect(decodeJwtHeaderUnverified(token)).toEqual({ alg: 'ES256' })
    })

    it('accepts a public "jwk" header (DPoP)', async () => {
      const key = new DummyKey(dummyJwk('P-256', { key_ops: ['sign'] }))
      for (const jwk of [key.bareJwk, key.publicJwk]) {
        const token = await key.createJwt({ alg: 'ES256', jwk }, claims())
        expect(decodeJwtHeaderUnverified(token).jwk).toEqual(jwk)
      }
    })

    test.each([
      { note: 'an "alg" of another curve', header: { alg: 'ES384' } },
      { note: 'a symmetric "alg"', header: { alg: 'HS256' } },
      { note: 'an unknown "alg"', header: { alg: 'none' } },
      { note: 'another key\'s "kid"', header: { alg: 'ES256', kid: 'other' } },
      {
        note: 'a "jwk" header with "d"',
        header: { alg: 'ES256', jwk: { ...dummyJwk(), kid: undefined } },
      },
      {
        note: 'a "jwk" header with "k"',
        header: { alg: 'ES256', jwk: { kty: 'EC', k: b64u(32) } },
      },
      {
        note: 'a "jwk" header with "priv"',
        header: { alg: 'ES256', jwk: { ...dummyJwk('ML-DSA-44') } },
      },
      {
        note: 'a "jwk" header with a null "d"',
        header: { alg: 'ES256', jwk: { kty: 'EC', d: null } },
      },
    ])('rejects $note before signing', async ({ header }) => {
      const key = new DummyKey(dummyJwk('P-256', { kid: 'kid' }))
      using signBytes = vi.spyOn(key, 'signBytes')
      await expect(
        key.createJwt(header as never, claims()),
      ).rejects.toBeInstanceOf(JwkError)
      expect(signBytes).not.toHaveBeenCalled()
    })

    // Untyped callers could pass a "toJSON": what is signed is what it returns
    test.each([
      {
        note: 'a private "jwk"',
        header: (key: DummyKey) => ({
          alg: 'ES256',
          jwk: key.bareJwk,
          toJSON: () => ({ alg: 'ES256', jwk: key.privateJwk }),
        }),
      },
      {
        note: 'a private "jwk", in the "jwk"',
        header: (key: DummyKey) => ({
          alg: 'ES256',
          jwk: { ...key.bareJwk, toJSON: () => key.privateJwk },
        }),
      },
      {
        note: 'another "alg"',
        header: () => ({ alg: 'ES256', toJSON: () => ({ alg: 'ES384' }) }),
      },
      {
        note: 'another "kid"',
        header: () => ({
          alg: 'ES256',
          toJSON: () => ({ alg: 'ES256', kid: 'other' }),
        }),
      },
    ])(
      'rejects a header whose "toJSON" substitutes $note before signing',
      async ({ header }) => {
        const key = new DummyKey(dummyJwk('P-256', { kid: 'kid' }))
        using signBytes = vi.spyOn(key, 'signBytes')
        await expect(
          key.createJwt(header(key) as never, claims()),
        ).rejects.toBeInstanceOf(JwkError)
        expect(signBytes).not.toHaveBeenCalled()
      },
    )

    it('signs the header "toJSON" returns, with the key\'s "kid"', async () => {
      const key = new DummyKey(dummyJwk('P-256', { kid: 'kid' }))
      const header = {
        alg: 'ES256',
        toJSON: () => ({ alg: 'ES256', typ: 'a' }),
      }
      const token = await key.createJwt(header as never, claims())
      expect(decodeJwtHeaderUnverified(token)).toEqual({
        alg: 'ES256',
        typ: 'a',
        kid: 'kid',
      })
    })

    test.each(['ES256', 'HS256', 'EdDSA'] as const)(
      'rejects a %s key whose "key_ops" lack "sign" before signing',
      async (alg) => {
        const type = DUMMY_KEY_TYPES[alg]
        const key = new DummyKey(
          dummyJwk(type, {
            key_ops: ['verify'],
            ...(type === 'oct' && { alg }),
          }),
        )
        using signBytes = vi.spyOn(key, 'signBytes')
        await expect(key.createJwt({ alg }, claims())).rejects.toBeInstanceOf(
          JwkError,
        )
        expect(signBytes).not.toHaveBeenCalled()
      },
    )

    test.each(['P-256', 'RSA', 'Ed25519', 'ML-DSA-44'] as const)(
      'rejects a public %s key before signing',
      async (type) => {
        const key = new DummyKey(dummyJwk(type))
        const publicKey = new DummyKey(key.publicJwk!)
        using signBytes = vi.spyOn(publicKey, 'signBytes')
        for (const alg of publicKey.algorithms) {
          await expect(
            publicKey.createJwt({ alg }, claims()),
          ).rejects.toBeInstanceOf(JwkError)
        }
        expect(signBytes).not.toHaveBeenCalled()
      },
    )

    it('rejects an "alg" an Ed25519 key is not bound to', async () => {
      const key = new DummyKey(dummyJwk('Ed25519', { alg: 'Ed25519' }))
      await expect(
        key.createJwt({ alg: 'EdDSA' }, claims()),
      ).rejects.toBeInstanceOf(JwkError)
    })

    it('signs fractional NumericDates unchanged', async () => {
      const key = new DummyKey(dummyJwk())
      const payload = {
        exp: NOW_S + 60.5,
        iat: NOW_S - 0.25,
        nbf: NOW_S - 0.75,
      }
      const token = await key.createJwt({ alg: 'ES256' }, payload)
      expect(decodeJwtUnverified(token).payload).toEqual(payload)
      await expect(key.verifyJwt(token, VERIFY)).resolves.toBeDefined()
    })

    test.each(
      ['exp', 'iat', 'nbf'].flatMap((claim) =>
        [-1, -0.5, 253402300800, Infinity, -Infinity, NaN].map((value) => ({
          claim,
          value,
        })),
      ),
    )('rejects "$claim" = $value before signing', async ({ claim, value }) => {
      const key = new DummyKey(dummyJwk())
      using signBytes = vi.spyOn(key, 'signBytes')
      await expect(
        key.createJwt({ alg: 'ES256' }, { ...claims(), [claim]: value }),
      ).rejects.toBeInstanceOf(JwtCreateError)
      expect(signBytes).not.toHaveBeenCalled()
    })

    test.each([
      { note: 'one byte short', signature: new Uint8Array(63) },
      { note: 'one byte long', signature: new Uint8Array(65) },
      { note: 'not a Uint8Array', signature: new ArrayBuffer(64) },
      { note: 'a string', signature: 'x'.repeat(64) },
    ])('rejects a signature $note', async ({ signature }) => {
      const key = new DummyKey(dummyJwk())
      using _ = vi
        .spyOn(key, 'signBytes')
        .mockReturnValue(signature as Uint8Array)
      await expect(
        key.createJwt({ alg: 'ES256' }, claims()),
      ).rejects.toBeInstanceOf(JwtCreateError)
    })

    it('rejects an RSA signature that is not as long as the modulus', async () => {
      const key = new DummyKey(dummyJwk('RSA'))
      using _ = vi.spyOn(key, 'signBytes').mockReturnValue(new Uint8Array(512))
      await expect(
        key.createJwt({ alg: 'PS256' }, claims()),
      ).rejects.toBeInstanceOf(JwtCreateError)
    })

    describe('ES256K signatures', () => {
      // The order of the secp256k1 group
      const N = BigInt(
        '0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141',
      )
      const toBytes = (value: bigint) =>
        Buffer.from(value.toString(16).padStart(64, '0'), 'hex')
      const R = Buffer.alloc(32, 0xab)

      test.each([
        { note: 'N - 1', s: N - 1n, expected: 1n },
        { note: '(N + 1) / 2', s: (N + 1n) / 2n, expected: (N - 1n) / 2n },
        { note: '(N - 1) / 2', s: (N - 1n) / 2n, expected: (N - 1n) / 2n },
        { note: '1', s: 1n, expected: 1n },
      ])('are normalized to low S, with S = $note', async ({ s, expected }) => {
        const key = new DummyKey(dummyJwk('secp256k1'))
        using _ = vi
          .spyOn(key, 'signBytes')
          .mockReturnValue(Buffer.concat([R, toBytes(s)]))
        const token = await key.createJwt({ alg: 'ES256K' }, claims())
        expect(Buffer.from(signatureOf(token))).toEqual(
          Buffer.concat([R, toBytes(expected)]),
        )
      })

      it('are the only ones normalized', async () => {
        const key = new DummyKey(dummyJwk('P-256'))
        const signature = Buffer.concat([R, toBytes(N - 1n)])
        using _ = vi.spyOn(key, 'signBytes').mockReturnValue(signature)
        const token = await key.createJwt({ alg: 'ES256' }, claims())
        expect(Buffer.from(signatureOf(token))).toEqual(signature)
      })
    })
  })

  describe('verifyJwt', () => {
    test.each(
      (
        ['HS256', 'ES256', 'ES512', 'PS256', 'EdDSA', 'ML-DSA-44'] as const
      ).flatMap((alg) => [
        { alg, note: 'one byte short', delta: -1 },
        { alg, note: 'one byte long', delta: 1 },
      ]),
    )(
      'rejects an $alg signature $note, without verifying it',
      async ({ alg, delta }) => {
        const key = keyFor(alg)
        const token = await key.createJwt({ alg }, claims())
        const signature = signatureOf(token)
        const resized = new Uint8Array(signature.length + delta)
        resized.set(signature.subarray(0, resized.length))

        using verifyBytes = vi.spyOn(key, 'verifyBytes')
        await expect(
          key.verifyJwt(withSignature(token, resized), VERIFY),
        ).rejects.toBeInstanceOf(JwsSignatureError)
        expect(verifyBytes).not.toHaveBeenCalled()
      },
    )

    it('rejects a tampered signature', async () => {
      const key = new DummyKey(dummyJwk())
      const token = await key.createJwt({ alg: 'ES256' }, claims())
      const signature = signatureOf(token)
      signature[0] ^= 1
      await expect(
        key.verifyJwt(withSignature(token, signature), VERIFY),
      ).rejects.toBeInstanceOf(JwsSignatureError)
    })

    it('rejects a tampered payload', async () => {
      const key = new DummyKey(dummyJwk())
      const token = await key.createJwt({ alg: 'ES256' }, claims())
      const other = await key.createJwt({ alg: 'ES256' }, { exp: NOW_S + 61 })
      const [header, , signature] = token.split('.')
      await expect(
        key.verifyJwt(`${header}.${other.split('.')[1]}.${signature}`, VERIFY),
      ).rejects.toBeInstanceOf(JwsSignatureError)
    })

    it("rejects another key's token", async () => {
      const key = new DummyKey(dummyJwk('P-256', { kid: 'a' }))
      const other = new DummyKey(dummyJwk('P-256', {}, 'other'))
      const token = await other.createJwt({ alg: 'ES256' }, claims())
      await expect(key.verifyJwt(token, VERIFY)).rejects.toBeInstanceOf(
        JwsSignatureError,
      )
    })

    test.each([
      {
        note: 'of another curve',
        jwk: dummyJwk('P-384'),
        alg: 'ES384',
        verifier: dummyJwk('P-256'),
      },
      {
        note: 'the key is not bound to',
        jwk: dummyJwk('Ed25519', { alg: 'EdDSA' }),
        alg: 'EdDSA',
        verifier: dummyJwk('Ed25519', { alg: 'Ed25519' }),
      },
    ] as const)(
      'rejects an "alg" $note',
      async ({ jwk, alg, verifier: verifierJwk }) => {
        const token = await new DummyKey(jwk).createJwt({ alg }, claims())
        const verifier = new DummyKey(verifierJwk)
        using verifyBytes = vi.spyOn(verifier, 'verifyBytes')
        await expect(verifier.verifyJwt(token, VERIFY)).rejects.toBeInstanceOf(
          JwsAlgorithmNotAllowedError,
        )
        expect(verifyBytes).not.toHaveBeenCalled()
      },
    )

    it('rejects an "alg" not in the "algorithms" option', async () => {
      const key = new DummyKey(dummyJwk('Ed25519'))
      const token = await key.createJwt({ alg: 'EdDSA' }, claims())
      await expect(
        key.verifyJwt(token, { ...VERIFY, algorithms: ['Ed25519'] }),
      ).rejects.toBeInstanceOf(JwsAlgorithmNotAllowedError)
      await expect(
        key.verifyJwt(token, { ...VERIFY, algorithms: ['EdDSA'] }),
      ).resolves.toBeDefined()
    })

    it('rejects an embedded "jwk"', async () => {
      const key = new DummyKey(dummyJwk())
      const token = await key.createJwt(
        { alg: 'ES256', jwk: key.bareJwk },
        claims(),
      )
      await expect(key.verifyJwt(token, VERIFY)).rejects.toBeInstanceOf(
        JwsInvalidError,
      )
    })

    it('checks the signature before the claims', async () => {
      const key = new DummyKey(dummyJwk())
      const token = await key.createJwt({ alg: 'ES256' }, { exp: NOW_S - 60 })
      await expect(key.verifyJwt(token, VERIFY)).rejects.toBeInstanceOf(
        JwtExpiredError,
      )

      const signature = signatureOf(token)
      signature[0] ^= 1
      await expect(
        key.verifyJwt(withSignature(token, signature), VERIFY),
      ).rejects.toBeInstanceOf(JwsSignatureError)
    })

    test.each([
      {
        note: 'clockTolerance: Infinity',
        options: { clockTolerance: Infinity },
      },
      { note: 'no "typ"', options: { typ: undefined } },
      { note: 'no "audience"', options: { audience: undefined } },
      { note: 'an invalid date', options: { currentDate: new Date(NaN) } },
    ])('throws a plain Error with $note', async ({ options }) => {
      const key = new DummyKey(dummyJwk())
      const token = await key.createJwt({ alg: 'ES256' }, claims())
      await expect(
        key.verifyJwt(token, { ...VERIFY, ...options } as never),
      ).rejects.toSatisfy((err) => {
        expect(err).not.toBeInstanceOf(JoseError)
        expect(err).not.toBeInstanceOf(TypeError)
        expect(err).toBeInstanceOf(Error)
        return true
      })
    })

    test.each([
      { note: '1', value: 1 },
      { note: '"true"', value: 'true' },
      { note: 'an object', value: {} },
    ])('only counts `true` as a match, not $note', async ({ value }) => {
      const key = new DummyKey(dummyJwk())
      const token = await key.createJwt({ alg: 'ES256' }, claims())
      using _ = vi
        .spyOn(key, 'verifyBytes')
        .mockReturnValue(value as unknown as boolean)
      await expect(key.verifyJwt(token, VERIFY)).rejects.toBeInstanceOf(
        JwsSignatureError,
      )
    })

    it('accepts an asynchronous match', async () => {
      const key = new DummyKey(dummyJwk())
      const token = await key.createJwt({ alg: 'ES256' }, claims())
      using _ = vi.spyOn(key, 'verifyBytes').mockResolvedValue(true)
      await expect(key.verifyJwt(token, VERIFY)).resolves.toBeDefined()
    })

    it('only counts `true` from an overridden verifyJws', async () => {
      const forger = new DummyKey(dummyJwk('P-256', {}, 'forger'))
      const token = await forger.createJwt({ alg: 'ES256' }, claims())
      const key = new NonBooleanKey(dummyJwk())
      await expect(key.verifyJwt(token, VERIFY)).rejects.toBeInstanceOf(
        JwsSignatureError,
      )
    })
  })

  describe('verifyJws', () => {
    const parse = (token: string) => {
      const [header, payload] = token.split('.')
      return {
        header: decodeJwtHeaderUnverified(token),
        payloadB64: payload,
        signingInput: new Uint8Array(Buffer.from(`${header}.${payload}`)),
        signature: new Uint8Array(signatureOf(token)),
      }
    }

    it('verifies the signature only', async () => {
      const key = new DummyKey(dummyJwk())
      const expired = await key.createJwt({ alg: 'ES256' }, { exp: 0 })
      await expect(key.verifyJws(parse(expired))).resolves.toBe(true)
    })

    it('returns false on a mismatch, or a signature of the wrong length', async () => {
      const key = new DummyKey(dummyJwk())
      const jws = parse(await key.createJwt({ alg: 'ES256' }, claims()))
      await expect(
        key.verifyJws({ ...jws, signature: jws.signature.map((b) => b ^ 1) }),
      ).resolves.toBe(false)
      await expect(
        key.verifyJws({ ...jws, signature: jws.signature.subarray(1) }),
      ).resolves.toBe(false)
      await expect(
        key.verifyJws({ ...jws, signature: new Uint8Array(0) }),
      ).resolves.toBe(false)
    })

    it('rejects an "alg" the key cannot use', async () => {
      const key = new DummyKey(dummyJwk())
      const jws = parse(await key.createJwt({ alg: 'ES256' }, claims()))
      const header: JwsHeader = { ...jws.header, alg: 'ES384' }
      await expect(key.verifyJws({ ...jws, header })).rejects.toBeInstanceOf(
        JwsAlgorithmNotAllowedError,
      )
    })
  })

  describe('deriveJwkThumbprint', () => {
    it('computes the RFC 7638 §3.1 example', async () => {
      const key = new DummyKey({
        kty: 'RSA',
        n: '0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbfAAtVT86zwu1RK7aPFFxuhDR1L6tSoc_BJECPebWKRXjBZCiFV4n3oknjhMstn64tZ_2W-5JsGY4Hc5n9yBXArwl93lqt7_RN5w6Cf0h4QyQ5v-65YGjQR0_FDW2QvzqY368QQMicAtaSqzs8KJZgnYb9c7d0zgdAZHzu6qMQvRL5hajrn1n91CbOpbISD08qNLyrdkt-bFTWhAI4vMQFh6WeZu0fM4lFd2NcRwr3XPksINHaQ-G_xBniIqbw0Ls1jF44-csFCur-kEgU8awapJzKnqDKgw',
        e: 'AQAB',
        alg: 'RS256',
        kid: '2011-04-29',
      })
      await expect(key.deriveJwkThumbprint()).resolves.toBe(
        'NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs',
      )
    })

    test.each(rfc9964.map((vector) => ({ note: vector.jwk.alg, vector })))(
      'computes the thumbprint of the RFC 9964 $note key, its "kid"',
      async ({ vector }) => {
        const key = new DummyKey(vector.jwk as Jwk)
        await expect(key.deriveJwkThumbprint()).resolves.toBe(vector.jwk.kid)
      },
    )

    test.each(ASYMMETRIC_TYPES)(
      'is the same for a %s private key and its public key',
      async (type) => {
        const key = new DummyKey(dummyJwk(type, { kid: 'kid' }))
        const publicKey = new DummyKey(key.publicJwk!)
        await expect(publicKey.deriveJwkThumbprint()).resolves.toBe(
          await key.deriveJwkThumbprint(),
        )
      },
    )

    test.each([
      { hash: 'sha256', length: 32 },
      { hash: 'sha384', length: 48 },
      { hash: 'sha512', length: 64 },
    ] as const)('uses $hash', async ({ hash, length }) => {
      const key = new DummyKey(dummyJwk())
      const thumbprint = await key.deriveJwkThumbprint(hash)
      expect(base64urlDecode(thumbprint)).toHaveLength(length)
    })
  })

  // A primitive's failure is classified by stage, whatever it is
  describe('a failing primitive', () => {
    const FAILURES = [
      {
        note: 'throws an Error',
        cause: new Error('platform failure'),
        async: false,
        passesThrough: false,
      },
      {
        note: 'throws a TypeError',
        cause: new TypeError('platform failure'),
        async: false,
        passesThrough: false,
      },
      {
        note: 'rejects',
        cause: new Error('platform failure'),
        async: true,
        passesThrough: false,
      },
      {
        note: 'throws a JoseError',
        cause: new JwkUnsupportedError(),
        async: false,
        passesThrough: true,
      },
    ]

    const fail =
      ({ cause, async }: (typeof FAILURES)[number]) =>
      (): never => {
        if (async) return Promise.reject(cause) as never
        throw cause
      }

    const expectError =
      (
        { cause, passesThrough }: (typeof FAILURES)[number],
        expected: typeof JwtCreateError | typeof JwkError,
      ) =>
      (err: unknown) => {
        if (passesThrough) {
          expect(err).toBe(cause)
        } else {
          assert(err instanceof expected)
          expect(err.cause).toBe(cause)
        }
        return true
      }

    test.each(FAILURES)(
      'signBytes: $note, giving a JwtCreateError',
      async (failure) => {
        const key = new DummyKey(dummyJwk())
        using _ = vi.spyOn(key, 'signBytes').mockImplementation(fail(failure))
        await expect(
          key.createJwt({ alg: 'ES256' }, claims()),
        ).rejects.toSatisfy(expectError(failure, JwtCreateError))
      },
    )

    test.each(FAILURES)(
      'verifyBytes: $note, giving a JwkError',
      async (failure) => {
        const key = new DummyKey(dummyJwk())
        const token = await key.createJwt({ alg: 'ES256' }, claims())
        using _ = vi.spyOn(key, 'verifyBytes').mockImplementation(fail(failure))
        await expect(key.verifyJwt(token, VERIFY)).rejects.toSatisfy(
          expectError(failure, JwkError),
        )
      },
    )

    test.each(FAILURES)('digest: $note, giving a JwkError', async (failure) => {
      const key = new DummyKey(dummyJwk())
      using _ = vi.spyOn(key, 'digest').mockImplementation(fail(failure))
      await expect(key.deriveJwkThumbprint()).rejects.toSatisfy(
        expectError(failure, JwkError),
      )
    })

    it('digest: returns no bytes, giving a JwkError', async () => {
      const key = new DummyKey(dummyJwk())
      using _ = vi
        .spyOn(key, 'digest')
        .mockReturnValue('digest' as unknown as Uint8Array)
      await expect(key.deriveJwkThumbprint()).rejects.toBeInstanceOf(JwkError)
    })
  })
})
