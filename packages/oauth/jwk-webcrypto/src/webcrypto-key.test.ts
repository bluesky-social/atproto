import { describe, expect, test } from 'vitest'
import { JwkError, type PublicJwk } from '@atproto/jwk'
import { createKeyPairKey } from './webcrypto-key.js'

const { subtle } = globalThis.crypto

const RS256 = {
  name: 'RSASSA-PKCS1-v1_5',
  hash: 'SHA-256',
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
}

/** A CryptoKeyPair, and the members of its public JWK */
async function generatePair(algorithm: RsaHashedKeyGenParams | Algorithm) {
  const pair = (await subtle.generateKey(algorithm, false, [
    'sign',
    'verify',
  ])) as CryptoKeyPair
  const { kty, crv, x, n, e } = await subtle.exportKey('jwk', pair.publicKey)
  return { pair, jwk: { kty, crv, x, n, e } }
}

describe(createKeyPairKey, () => {
  test.each([
    {
      note: 'RSA, bound to the hash of the pair',
      algorithm: RS256,
      alg: 'RS256',
      algorithms: ['RS256'],
    },
    {
      note: 'Ed25519, without "alg"',
      algorithm: { name: 'Ed25519' },
      alg: undefined,
      algorithms: ['Ed25519', 'EdDSA'],
    },
    {
      note: 'Ed25519, bound to EdDSA',
      algorithm: { name: 'Ed25519' },
      alg: 'EdDSA',
      algorithms: ['EdDSA'],
    },
  ])('accepts a JWK of the pair: $note', async (row) => {
    const { algorithm, alg, algorithms } = row
    const { pair, jwk } = await generatePair(algorithm)
    const key = createKeyPairKey({ ...jwk, alg } as PublicJwk, pair)
    expect(key.algorithms).toEqual(algorithms)
    expect(Object.isFrozen(key.cryptoKeyPair)).toBe(true)
  })

  // A CryptoKey is bound to one hash and padding: so must the key be
  test.each([
    { note: 'an RSA JWK without "alg"', alg: undefined },
    { note: 'an RSA JWK of another padding', alg: 'PS256' },
    { note: 'an RSA JWK of another hash', alg: 'RS512' },
  ])('rejects $note', async ({ alg }) => {
    const { pair, jwk } = await generatePair(RS256)
    expect(() => createKeyPairKey({ ...jwk, alg } as PublicJwk, pair)).toThrow(
      JwkError,
    )
  })

  test('rejects the JWK of another key type', async () => {
    const rsa = await generatePair(RS256)
    const ed25519 = await generatePair({ name: 'Ed25519' })
    expect(() => createKeyPairKey(rsa.jwk as PublicJwk, ed25519.pair)).toThrow(
      JwkError,
    )
  })
})
