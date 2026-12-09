import { describe, expect, test } from 'vitest'
import { b64u, ecP256, mlDsa44 } from './_jwk-fixtures.test.js'
import { htuSchema, jwtHeaderSchema, jwtPayloadSchema } from './jwt.js'

describe('htuSchema', () => {
  test.each([
    { note: 'an https URL', htu: 'https://pds.example/oauth/token' },
    { note: 'an http URL with a port', htu: 'http://localhost:2583/xrpc/x' },
    { note: 'an escaped "?" and "#"', htu: 'https://pds.example/a%3Fb%23c' },
  ])('accepts $note', ({ htu }) => {
    expect(htuSchema.parse(htu)).toBe(htu)
    expect(jwtPayloadSchema.parse({ htu })).toEqual({ htu })
  })

  const QUERY = 'Query string not allowed'
  const FRAGMENT = 'Fragment not allowed'

  test.each([
    { note: 'a query', htu: 'https://pds.example/x?foo=bar', issues: [QUERY] },
    { note: 'an empty query', htu: 'https://pds.example/x?', issues: [QUERY] },
    {
      note: 'a fragment',
      htu: 'https://pds.example/x#foo',
      issues: [FRAGMENT],
    },
    {
      note: 'an empty fragment',
      htu: 'https://pds.example/x#',
      issues: [FRAGMENT],
    },
    {
      note: 'an empty query and fragment',
      htu: 'https://pds.example/x?#',
      issues: [QUERY, FRAGMENT],
    },
    {
      note: 'a "?" in the fragment',
      htu: 'https://pds.example/x#a?b',
      issues: [FRAGMENT],
    },
    {
      note: 'a "?" ending the host',
      htu: 'https://pds.example?',
      issues: [QUERY],
    },
    {
      note: 'credentials',
      htu: 'https://user:pass@pds.example/x',
      issues: ['Credentials not allowed'],
    },
    {
      note: 'another protocol',
      htu: 'wss://pds.example/x',
      issues: ['Only http: and https: protocols are allowed'],
    },
  ])('rejects $note', ({ htu, issues }) => {
    const result = htuSchema.safeParse(htu)
    expect(result.error?.issues.map((i) => i.message)).toEqual(issues)
    expect(jwtPayloadSchema.safeParse({ htu }).success).toBe(false)
  })

  test.each(['not a url', '/x?', ''])('rejects %j', (htu) => {
    expect(htuSchema.safeParse(htu).success).toBe(false)
  })
})

describe('jwtPayloadSchema', () => {
  const NUMERIC_DATES = ['exp', 'nbf', 'iat', 'auth_time', 'updated_at']

  describe.each(NUMERIC_DATES)('%s', (claim) => {
    test.each([
      { value: 0 },
      { value: -0 },
      { value: 1.5 },
      { value: 1796774400.123 },
      { value: 253402300799.5 },
    ])('accepts $value', ({ value }) => {
      expect(jwtPayloadSchema.parse({ [claim]: value })).toEqual({
        [claim]: value,
      })
    })

    test.each([
      { value: -1 },
      { value: -0.5 },
      { value: 253402300800 },
      { value: Infinity },
      { value: -Infinity },
      { value: NaN },
      { value: '1' },
      { value: null },
    ])('rejects $value', ({ value }) => {
      expect(jwtPayloadSchema.safeParse({ [claim]: value }).success).toBe(false)
    })
  })

  test.each([
    { note: 'a public key', jwk: ecP256, ok: true },
    { note: 'an AKP public key', jwk: mlDsa44, ok: true },
    { note: 'a private key', jwk: { ...ecP256, d: b64u(32) }, ok: false },
    { note: 'an EC key with "k"', jwk: { ...ecP256, k: b64u(32) }, ok: false },
    {
      note: 'an EC key with "priv"',
      jwk: { ...ecP256, priv: b64u(32) },
      ok: false,
    },
  ])('"cnf.jwk": $note', ({ jwk, ok }) => {
    const result = jwtPayloadSchema.safeParse({ cnf: { jwk } })
    expect(result.success).toBe(ok)
    if (ok) expect(result.data?.cnf?.jwk).toEqual(jwk)
  })
})

describe('jwtHeaderSchema', () => {
  test.each([
    { note: 'a public key without "kid"', jwk: ecP256, ok: true },
    { note: 'an AKP public key, "alg" and "pub" kept', jwk: mlDsa44, ok: true },
    { note: 'a private key', jwk: { ...ecP256, d: b64u(32) }, ok: false },
    { note: 'an EC key with "p"', jwk: { ...ecP256, p: b64u(32) }, ok: false },
    {
      note: 'a non-canonical key',
      jwk: { ...ecP256, x: `${ecP256.x}=` },
      ok: false,
    },
  ])('"jwk": $note', ({ jwk, ok }) => {
    const result = jwtHeaderSchema.safeParse({ alg: 'ES256', jwk })
    expect(result.success).toBe(ok)
    if (ok) expect(result.data?.jwk).toEqual(jwk)
  })
})
