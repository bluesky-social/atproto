import { describe, expect, test } from 'vitest'
import { jwkAlgorithms } from './alg.js'
import type { JwkBase } from './jwk.js'

const ECDH_ES = [
  'ECDH-ES',
  'ECDH-ES+A128KW',
  'ECDH-ES+A192KW',
  'ECDH-ES+A256KW',
]

const ed25519 = { kty: 'OKP', crv: 'Ed25519', x: 'x' }
const x25519 = { kty: 'OKP', crv: 'X25519', x: 'x' }
const p256 = { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' }
const rsa = { kty: 'RSA', n: 'n', e: 'e' }
const oct = { kty: 'oct', k: 'k' }

const RSA_SIG = ['PS256', 'PS384', 'PS512', 'RS256', 'RS384', 'RS512']
// "RSA1_5" is only available in NodeJS, where these tests run
const RSA_ENC = [
  'RSA-OAEP',
  'RSA-OAEP-256',
  'RSA-OAEP-384',
  'RSA-OAEP-512',
  'RSA1_5',
]

describe(jwkAlgorithms, () => {
  // RFC 8037: Ed25519 and Ed448 only sign, X25519 and X448 only agree on keys.
  test.each<{
    note: string
    jwk: JwkBase & Record<string, unknown>
    algs: string[]
  }>([
    { note: 'OKP Ed25519', jwk: ed25519, algs: ['EdDSA'] },
    { note: 'OKP Ed448', jwk: { ...ed25519, crv: 'Ed448' }, algs: ['EdDSA'] },
    {
      note: 'OKP Ed25519 for "sig"',
      jwk: { ...ed25519, use: 'sig' },
      algs: ['EdDSA'],
    },
    {
      note: 'OKP Ed25519 for "enc"',
      jwk: { ...ed25519, use: 'enc' },
      algs: [],
    },
    {
      note: 'OKP Ed25519 to sign',
      jwk: { ...ed25519, key_ops: ['sign'] },
      algs: ['EdDSA'],
    },
    {
      note: 'OKP Ed25519 with "alg"',
      jwk: { ...ed25519, alg: 'EdDSA' },
      algs: ['EdDSA'],
    },
    { note: 'OKP X25519', jwk: x25519, algs: ECDH_ES },
    { note: 'OKP X448', jwk: { ...x25519, crv: 'X448' }, algs: ECDH_ES },
    {
      note: 'OKP X25519 for "enc"',
      jwk: { ...x25519, use: 'enc' },
      algs: ECDH_ES,
    },
    { note: 'OKP X25519 for "sig"', jwk: { ...x25519, use: 'sig' }, algs: [] },
    // Private key operations, without "alg"
    {
      note: 'EC to sign',
      jwk: { ...p256, key_ops: ['sign'] },
      algs: ['ES256'],
    },
    {
      note: 'EC to verify',
      jwk: { ...p256, key_ops: ['verify'] },
      algs: ['ES256'],
    },
    {
      note: 'EC to derive bits',
      jwk: { ...p256, key_ops: ['deriveBits'] },
      algs: ECDH_ES,
    },
    { note: 'RSA to sign', jwk: { ...rsa, key_ops: ['sign'] }, algs: RSA_SIG },
    {
      note: 'RSA to decrypt',
      jwk: { ...rsa, key_ops: ['decrypt'] },
      algs: RSA_ENC,
    },
    {
      note: 'RSA to unwrap',
      jwk: { ...rsa, key_ops: ['unwrapKey'] },
      algs: RSA_ENC,
    },
    {
      note: 'oct to sign',
      jwk: { ...oct, key_ops: ['sign'] },
      algs: ['HS256', 'HS384', 'HS512'],
    },
  ])('$note', ({ jwk, algs }) => {
    expect(Array.from(jwkAlgorithms(jwk))).toEqual(algs)
  })

  test('OKP with an unknown curve', () => {
    const jwk: JwkBase = { ...ed25519, crv: 'Ed1' } as JwkBase
    expect(() => Array.from(jwkAlgorithms(jwk))).toThrow(
      'Unsupported crv "Ed1"',
    )
  })
})
