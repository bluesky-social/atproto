import { describe, expect, test } from 'vitest'
import { JWS_ALGORITHMS } from '@atproto/jwk'
import {
  WEBCRYPTO_ALGORITHMS,
  generateKeyParams,
  jwsAlgorithmForKeyAlgorithm,
} from './webcrypto-algorithms.js'

describe('WEBCRYPTO_ALGORITHMS', () => {
  test.each(JWS_ALGORITHMS)('%s', (alg) => {
    const params = WEBCRYPTO_ALGORITHMS[alg]
    if (alg === 'ES256K') {
      expect(params).toBeUndefined()
      return
    }
    // The CryptoKey of a key pair maps back to the same parameters
    expect(params).toBeDefined()
    expect(
      WEBCRYPTO_ALGORITHMS[jwsAlgorithmForKeyAlgorithm(params!.key)!],
    ).toBe(alg === 'EdDSA' ? WEBCRYPTO_ALGORITHMS.Ed25519 : params)
  })
})

describe(generateKeyParams, () => {
  test.each([
    {
      alg: 'RS256',
      expected: {
        name: 'RSASSA-PKCS1-v1_5',
        hash: 'SHA-256',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
      },
    },
    {
      alg: 'PS512',
      expected: {
        name: 'RSA-PSS',
        hash: 'SHA-512',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
      },
    },
    { alg: 'HS256', expected: { name: 'HMAC', hash: 'SHA-256', length: 256 } },
    { alg: 'HS384', expected: { name: 'HMAC', hash: 'SHA-384', length: 384 } },
    { alg: 'HS512', expected: { name: 'HMAC', hash: 'SHA-512', length: 512 } },
    { alg: 'ES512', expected: { name: 'ECDSA', namedCurve: 'P-521' } },
    { alg: 'EdDSA', expected: { name: 'Ed25519' } },
    { alg: 'ML-DSA-87', expected: { name: 'ML-DSA-87' } },
    { alg: 'ES256K', expected: undefined },
  ] as const)('$alg', ({ alg, expected }) => {
    expect(generateKeyParams(alg)).toEqual(expected)
  })
})

describe(jwsAlgorithmForKeyAlgorithm, () => {
  test.each([
    {
      note: 'P-256',
      algorithm: { name: 'ECDSA', namedCurve: 'P-256' },
      expected: 'ES256',
    },
    {
      note: 'P-521',
      algorithm: { name: 'ECDSA', namedCurve: 'P-521' },
      expected: 'ES512',
    },
    {
      note: 'RSA-PSS (RsaHashedKeyAlgorithm)',
      algorithm: {
        name: 'RSA-PSS',
        hash: { name: 'SHA-384' },
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
      },
      expected: 'PS384',
    },
    {
      note: 'RSASSA-PKCS1-v1_5',
      algorithm: { name: 'RSASSA-PKCS1-v1_5', hash: { name: 'SHA-512' } },
      expected: 'RS512',
    },
    { note: 'Ed25519', algorithm: { name: 'Ed25519' }, expected: 'Ed25519' },
    {
      note: 'ML-DSA-44',
      algorithm: { name: 'ML-DSA-44' },
      expected: 'ML-DSA-44',
    },
    {
      note: 'P-512 (no such curve)',
      algorithm: { name: 'ECDSA', namedCurve: 'P-512' },
      expected: undefined,
    },
    {
      note: 'secp256k1',
      algorithm: { name: 'ECDSA', namedCurve: 'K-256' },
      expected: undefined,
    },
    {
      note: 'ECDSA without curve',
      algorithm: { name: 'ECDSA' },
      expected: undefined,
    },
    { note: 'Ed448', algorithm: { name: 'Ed448' }, expected: undefined },
    { note: 'X25519', algorithm: { name: 'X25519' }, expected: undefined },
    {
      note: 'ECDH',
      algorithm: { name: 'ECDH', namedCurve: 'P-256' },
      expected: undefined,
    },
    {
      note: 'RSA-OAEP',
      algorithm: { name: 'RSA-OAEP', hash: { name: 'SHA-256' } },
      expected: undefined,
    },
    {
      note: 'SHA-1 RSA',
      algorithm: { name: 'RSASSA-PKCS1-v1_5', hash: { name: 'SHA-1' } },
      expected: undefined,
    },
    { note: 'null', algorithm: null, expected: undefined },
    { note: 'a string', algorithm: 'ECDSA', expected: undefined },
  ])('$note', ({ algorithm, expected }) => {
    expect(jwsAlgorithmForKeyAlgorithm(algorithm)).toBe(expected)
  })
})
