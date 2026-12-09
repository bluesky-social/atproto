import { assert, describe, expect, it, test } from 'vitest'
import {
  b64u,
  ecP256,
  ecP384,
  ecP521,
  ecSecp256k1,
  ed25519,
  mlDsa44,
  oct,
  rsa2048,
} from './_jwk-fixtures.test.js'
import { JwkError } from './errors.js'
import type { Jwk } from './jwk.js'
import {
  JWS_ALGORITHMS,
  JWS_ALGORITHM_INFO,
  type JwsAlgorithm,
  isJwsAlgorithm,
  isSymmetricJwsAlgorithm,
  jwsAlgorithmsForJwk,
} from './jws-algorithms.js'

const ML_DSA = ['ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87']
const RSA_SIG = ['PS256', 'PS384', 'PS512', 'RS256', 'RS384', 'RS512']
const HMAC = ['HS256', 'HS384', 'HS512']

describe('JWS_ALGORITHM_INFO', () => {
  it('describes every algorithm, in registry order', () => {
    expect(Object.keys(JWS_ALGORITHM_INFO)).toEqual(JWS_ALGORITHMS)
  })

  it('is frozen', () => {
    expect(Object.isFrozen(JWS_ALGORITHMS)).toBe(true)
    expect(Object.isFrozen(JWS_ALGORITHM_INFO)).toBe(true)
    for (const info of Object.values(JWS_ALGORITHM_INFO)) {
      expect(Object.isFrozen(info)).toBe(true)
    }
  })

  test.each(JWS_ALGORITHMS)('%s', (alg) => {
    const info = JWS_ALGORITHM_INFO[alg]
    // Short: at most 512 byte signatures (RSA: a 4096 bit modulus)
    expect(info.short).toBe((info.signatureLength ?? 512) <= 512)
    expect(info.short).toBe(!ML_DSA.includes(alg))
    expect(info.signatureLength === undefined).toBe(info.kty === 'RSA')
    expect(info.minSecretLength === undefined).toBe(info.family !== 'hmac')
    expect(info.publicKeyLength === undefined).toBe(info.family !== 'ml-dsa')
    expect(info.crv === undefined).toBe(info.kty !== 'EC' && info.kty !== 'OKP')
    expect(info.hash === undefined).toBe(
      info.family === 'eddsa' || info.family === 'ml-dsa',
    )
    if (info.family === 'hmac') {
      expect(info.minSecretLength).toBe(info.signatureLength)
    }
  })
})

describe(isJwsAlgorithm, () => {
  test.each(JWS_ALGORITHMS)('%s', (alg) => {
    expect(isJwsAlgorithm(alg)).toBe(true)
  })

  test.each([
    'none',
    'es256',
    'ES256 ',
    'Ed448',
    'RSA-OAEP',
    'ECDH-ES',
    'ML-DSA',
    '',
    'toString',
    '__proto__',
    'constructor',
    undefined,
    null,
    256,
    ['ES256'],
  ])('%o', (value) => {
    expect(isJwsAlgorithm(value)).toBe(false)
  })
})

describe(isSymmetricJwsAlgorithm, () => {
  test.each(JWS_ALGORITHMS)('%s', (alg) => {
    expect(isSymmetricJwsAlgorithm(alg)).toBe(HMAC.includes(alg))
  })
})

describe(jwsAlgorithmsForJwk, () => {
  test.each<{ note: string; jwk: Record<string, unknown>; algs: string[] }>([
    { note: 'EC P-256', jwk: ecP256, algs: ['ES256'] },
    { note: 'EC P-384', jwk: ecP384, algs: ['ES384'] },
    { note: 'EC P-521', jwk: ecP521, algs: ['ES512'] },
    { note: 'EC secp256k1', jwk: ecSecp256k1, algs: ['ES256K'] },
    {
      note: 'EC with its "alg"',
      jwk: { ...ecP384, alg: 'ES384' },
      algs: ['ES384'],
    },
    {
      note: 'EC secp256k1 with its "alg"',
      jwk: { ...ecSecp256k1, alg: 'ES256K' },
      algs: ['ES256K'],
    },
    // RFC 9864: an alg-less Ed25519 key may be used under both identifiers
    { note: 'OKP Ed25519', jwk: ed25519, algs: ['Ed25519', 'EdDSA'] },
    {
      note: 'OKP Ed25519 with "alg" EdDSA',
      jwk: { ...ed25519, alg: 'EdDSA' },
      algs: ['EdDSA'],
    },
    {
      note: 'OKP Ed25519 with "alg" Ed25519',
      jwk: { ...ed25519, alg: 'Ed25519' },
      algs: ['Ed25519'],
    },
    {
      note: 'OKP Ed25519 for "sig"',
      jwk: { ...ed25519, use: 'sig' },
      algs: ['Ed25519', 'EdDSA'],
    },
    {
      note: 'OKP Ed25519 to sign',
      jwk: { ...ed25519, key_ops: ['sign'] },
      algs: ['Ed25519', 'EdDSA'],
    },
    { note: 'RSA', jwk: rsa2048, algs: RSA_SIG },
    {
      note: 'RSA with "alg"',
      jwk: { ...rsa2048, alg: 'RS256' },
      algs: ['RS256'],
    },
    // Private key operations count, without "alg"
    {
      note: 'EC to sign',
      jwk: { ...ecP256, key_ops: ['sign'] },
      algs: ['ES256'],
    },
    {
      note: 'EC to verify',
      jwk: { ...ecP256, key_ops: ['verify'] },
      algs: ['ES256'],
    },
    {
      note: 'EC to sign and decrypt',
      jwk: { ...ecP256, key_ops: ['sign', 'decrypt'] },
      algs: ['ES256'],
    },
    {
      note: 'RSA to sign',
      jwk: { ...rsa2048, key_ops: ['sign'] },
      algs: RSA_SIG,
    },
    { note: 'oct of 32 bytes', jwk: oct, algs: ['HS256'] },
    {
      note: 'oct of 48 bytes',
      jwk: { kty: 'oct', k: b64u(48) },
      algs: HMAC.slice(0, 2),
    },
    { note: 'oct of 64 bytes', jwk: { kty: 'oct', k: b64u(64) }, algs: HMAC },
    { note: 'oct of 100 bytes', jwk: { kty: 'oct', k: b64u(100) }, algs: HMAC },
    {
      note: 'oct to sign',
      jwk: { ...oct, key_ops: ['sign'] },
      algs: ['HS256'],
    },
    // The importers enforce the minimum length, unless told not to
    {
      note: 'oct too short for its "alg"',
      jwk: { kty: 'oct', k: b64u(16), alg: 'HS512' },
      algs: ['HS512'],
    },
    { note: 'AKP', jwk: mlDsa44, algs: ['ML-DSA-44'] },
  ])('$note', ({ jwk, algs }) => {
    const result = jwsAlgorithmsForJwk(jwk as Jwk)
    expect(result).toEqual(algs)
    expect(Object.isFrozen(result)).toBe(true)
  })

  test.each<{ note: string; jwk: Record<string, unknown> }>([
    {
      note: 'EC with another curve\'s "alg"',
      jwk: { ...ecP256, alg: 'ES384' },
    },
    { note: 'EC P-256 with "alg" ES256K', jwk: { ...ecP256, alg: 'ES256K' } },
    { note: 'EC with an unknown curve', jwk: { ...ecP256, crv: 'P-192' } },
    { note: 'EC with an inherited curve', jwk: { ...ecP256, crv: 'toString' } },
    {
      note: 'OKP with an inherited curve',
      jwk: { ...ed25519, crv: '__proto__' },
    },
    { note: 'an inherited "kty"', jwk: { kty: 'constructor' } },
    { note: 'an inherited "alg"', jwk: { ...ecP256, alg: 'toString' } },
    { note: 'EC with an RSA "alg"', jwk: { ...ecP256, alg: 'RS256' } },
    { note: 'OKP Ed448', jwk: { ...ed25519, crv: 'Ed448' } },
    {
      note: 'OKP Ed448 with "alg" EdDSA',
      jwk: { ...ed25519, crv: 'Ed448', alg: 'EdDSA' },
    },
    { note: 'OKP X25519', jwk: { ...ed25519, crv: 'X25519' } },
    { note: 'OKP X448', jwk: { ...ed25519, crv: 'X448' } },
    { note: 'OKP Ed25519 for "enc"', jwk: { ...ed25519, use: 'enc' } },
    { note: 'EC to derive bits', jwk: { ...ecP256, key_ops: ['deriveBits'] } },
    { note: 'RSA to decrypt', jwk: { ...rsa2048, key_ops: ['decrypt'] } },
    { note: 'RSA to unwrap', jwk: { ...rsa2048, key_ops: ['unwrapKey'] } },
    { note: 'RSA with "alg" RSA-OAEP', jwk: { ...rsa2048, alg: 'RSA-OAEP' } },
    { note: 'RSA with "alg" none', jwk: { ...rsa2048, alg: 'none' } },
    { note: 'oct with an RSA "alg"', jwk: { ...oct, alg: 'RS256' } },
    { note: 'oct too short for HS256', jwk: { kty: 'oct', k: b64u(31) } },
    { note: 'oct with a padded "k"', jwk: { kty: 'oct', k: `${b64u(32)}=` } },
    { note: 'oct without "k"', jwk: { kty: 'oct' } },
    { note: 'AKP without "alg"', jwk: { ...mlDsa44, alg: undefined } },
    { note: 'AKP with an EC "alg"', jwk: { ...mlDsa44, alg: 'ES256' } },
    { note: 'an unknown "kty"', jwk: { kty: 'XYZ' } },
  ])('rejects $note', ({ jwk }) => {
    expect(() => jwsAlgorithmsForJwk(jwk as Jwk)).toThrow(JwkError)
  })

  it('does not echo key values in its errors', () => {
    const alg = 'not-an-alg-<secret>'
    try {
      jwsAlgorithmsForJwk({ ...ecP256, alg } as unknown as Jwk)
      assert.fail('expected an error')
    } catch (err) {
      assert(err instanceof JwkError)
      expect(err.message).not.toContain('<secret>')
    }
  })

  it('binds every algorithm to its key type', () => {
    for (const alg of JWS_ALGORITHMS) {
      const { kty, crv } = JWS_ALGORITHM_INFO[alg]
      const algs: readonly JwsAlgorithm[] = jwsAlgorithmsForJwk({
        ...{ EC: ecP256, OKP: ed25519, RSA: rsa2048, oct, AKP: mlDsa44 }[kty],
        ...(crv && { crv }),
        alg,
      } as Jwk)
      expect(algs).toEqual([alg])
    }
  })
})
