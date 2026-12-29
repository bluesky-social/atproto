import { describe, expect, it, test } from 'vitest'
import { type Jwk, ValidationError } from '@atproto/jwk'
import { DummyKey, dummyJwk } from './_dummy-key.js'

describe('Key#jwk', () => {
  it('is a copy, unaffected by later changes to the JWK it was made from', () => {
    const jwk = dummyJwk({ kid: 'kid', key_ops: ['sign'] })
    const key = new DummyKey(jwk)
    expect(key.algorithms).toEqual(['ES256'])

    Object.assign(jwk, { kid: 'other', alg: 'ES384' })
    jwk.key_ops!.splice(0, 1, 'decrypt')

    expect(key.kid).toBe('kid')
    expect(key.alg).toBeUndefined()
    expect(key.keyOps).toEqual(['sign'])
    expect(key.algorithms).toEqual(['ES256'])
    expect(key.matches({ usage: 'sign' })).toBe(true)
    expect(key.matches({ usage: 'decrypt' })).toBe(false)
  })

  it('is JSON data', () => {
    const key = new DummyKey(
      dummyJwk({
        kid: 'kid',
        ext: undefined,
        revoked: { revoked_at: 0, toJSON: () => ({ revoked_at: 1 }) },
      }),
    )
    expect(key.jwk).not.toHaveProperty('ext')
    expect(key.jwk.revoked).toStrictEqual({ revoked_at: 1 })
  })

  it('drops unknown members, including a "__proto__" one', () => {
    const jwk = JSON.parse(
      '{"kty":"EC","crv":"P-256","x":"x","y":"y","d":"d","foo":"bar","__proto__":{"revoked":{"revoked_at":0}}}',
    )
    const key = new DummyKey(jwk)
    expect(key.jwk).toStrictEqual(dummyJwk())
    expect(Object.getPrototypeOf(key.jwk)).toBe(Object.prototype)
    expect(Object.hasOwn(key.jwk, '__proto__')).toBe(false)
    expect(key.isRevoked).toBe(false)
  })

  it('rejects an invalid JWK', () => {
    expect(() => new DummyKey({ kty: 'EC', crv: 'P-256' } as Jwk)).toThrow(
      ValidationError,
    )
    // As validated once JSON: a JWK in which "x" is not JSON
    expect(() => new DummyKey(dummyJwk({ x: () => 'x' }) as Jwk)).toThrow(
      ValidationError,
    )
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
    expect(() => new DummyKey(jwk as Jwk)).toThrow(ValidationError)
  })

  it('is deeply frozen', () => {
    const key = new DummyKey(
      dummyJwk({ key_ops: ['sign'], revoked: { revoked_at: 0 } }),
    )
    expect(Object.isFrozen(key.jwk)).toBe(true)
    expect(Object.isFrozen(key.jwk.key_ops)).toBe(true)
    expect(Object.isFrozen(key.jwk.revoked)).toBe(true)
    expect(() => (key.jwk.key_ops as string[]).push('decrypt')).toThrow(
      TypeError,
    )
  })
})

describe('Key#publicJwk', () => {
  it('is deeply frozen', () => {
    const key = new DummyKey(dummyJwk({ kid: 'kid', key_ops: ['sign'] }))
    const { publicJwk } = key
    expect(publicJwk).toStrictEqual({
      kty: 'EC',
      crv: 'P-256',
      x: 'x',
      y: 'y',
      kid: 'kid',
      key_ops: ['verify'],
    })
    expect(Object.isFrozen(publicJwk)).toBe(true)
    expect(Object.isFrozen(publicJwk!.key_ops)).toBe(true)
    expect(key.publicJwk).toBe(publicJwk)
  })
})

describe('Key#matches', () => {
  const NOW = new Date('2026-01-01T00:00:00Z')
  const NOW_S = NOW.getTime() / 1e3

  const key = (extra: Record<string, unknown> = {}) =>
    new DummyKey(dummyJwk({ kid: 'kid', ...extra }))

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
  ])('a key $note', ({ jwk, opts, matches }) => {
    expect(key(jwk).matches({ ...opts, currentDate: NOW })).toBe(matches)
  })

  it('checks "nbf" and "exp" against the current date by default', () => {
    const now = Math.floor(Date.now() / 1e3)
    expect(key({ exp: now + 60 }).matches({})).toBe(true)
    expect(key({ exp: now - 60 }).matches({})).toBe(false)
    expect(key({ nbf: now + 60 }).matches({})).toBe(false)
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

  test.each([
    // A private key without "key_ops" allows anything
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
      note: 'private, to sign',
      jwk: { key_ops: ['sign'] },
      usage: 'encrypt',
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
      note: 'public, for "sig"',
      jwk: { d: undefined, use: 'sig' },
      usage: 'encrypt',
      matches: false,
    },
    {
      note: 'public, for "enc"',
      jwk: { d: undefined, use: 'enc' },
      usage: 'encrypt',
      matches: true,
    },
    {
      note: 'public, for "enc"',
      jwk: { d: undefined, use: 'enc' },
      usage: 'verify',
      matches: false,
    },
  ] as const)('$note key, usage $usage', ({ jwk, usage, matches }) => {
    expect(key(jwk).matches({ usage })).toBe(matches)
  })
})
