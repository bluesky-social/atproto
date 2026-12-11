import { randomUUID } from 'node:crypto'
import { EmbeddedJWK, calculateJwkThumbprint, jwtVerify } from 'jose'
import { describe, expect, it, test } from 'vitest'
import { type Jwk, JwkError } from '@atproto/jwk'
import { JoseKey } from '@atproto/jwk-jose'
import { WebcryptoKey } from '@atproto/jwk-webcrypto'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// A DPoP proof, as signed with the key
const proof = (key: WebcryptoKey, alg = key.alg!) =>
  key.createJwt(
    { alg, typ: 'dpop+jwt', jwk: key.bareJwk },
    {
      iat: Math.floor(Date.now() / 1e3),
      jti: randomUUID(),
      htm: 'POST',
      htu: 'https://issuer.example/oauth/token',
    },
  )

describe(WebcryptoKey, () => {
  test.each(['ES256', 'PS256'])('generates a %s key', async (alg) => {
    const key = await WebcryptoKey.generate([alg])

    expect(key).toBeInstanceOf(WebcryptoKey)
    expect(key.kid).toMatch(UUID)
    expect(key.alg).toBe(alg)
    expect(key.algorithms).toEqual([alg])
    expect(key.isPrivate).toBe(true)
    // The private key cannot be exported: the JWK is the public one
    expect(key.cryptoKeyPair.privateKey.extractable).toBe(false)
    expect(key.jwk).not.toHaveProperty('d')
    expect(key.publicJwk).not.toHaveProperty('d')
    expect(key.bareJwk).not.toHaveProperty('d')
  })

  it('makes DPoP proofs that verify with their embedded JWK', async () => {
    const key = await WebcryptoKey.generate(['ES256'])

    const { protectedHeader } = await jwtVerify(await proof(key), EmbeddedJWK, {
      typ: 'dpop+jwt',
    })
    expect(protectedHeader).toMatchObject({ alg: 'ES256', kid: key.kid })
    expect(protectedHeader.jwk).toEqual(key.bareJwk)
    expect(await calculateJwkThumbprint(protectedHeader.jwk!)).toBe(
      await key.deriveJwkThumbprint(),
    )
  })

  test.each(['ES256', 'PS256'])(
    'verifies the %s JWTs it signs',
    async (alg) => {
      const key = await WebcryptoKey.generate([alg])
      const jwt = await key.createJwt(
        { alg },
        { iss: 'https://issuer.example' },
      )
      await expect(key.verifyJwt(jwt)).resolves.toHaveProperty(
        'payload.iss',
        'https://issuer.example',
      )
    },
  )

  it('is restored from its CryptoKeyPair', async () => {
    const key = await WebcryptoKey.generate(['ES256'])
    const restored = await WebcryptoKey.fromKeypair(key.cryptoKeyPair, key.kid)

    expect(restored.kid).toBe(key.kid)
    expect(restored.alg).toBe('ES256')
    expect(restored.bareJwk).toEqual(key.bareJwk)
    const { protectedHeader } = await jwtVerify(
      await proof(restored),
      EmbeddedJWK,
    )
    expect(await calculateJwkThumbprint(protectedHeader.jwk!)).toBe(
      await key.deriveJwkThumbprint(),
    )
  })

  it('only signs with its own algorithm', async () => {
    const key = await WebcryptoKey.generate(['ES256'])
    await expect(proof(key, 'ES384')).rejects.toSatisfy((err: Error) => {
      expect(err.cause).toBeInstanceOf(JwkError)
      expect((err.cause as Error).message).toBe(
        'Key cannot be used with algorithm "ES384"',
      )
      return true
    })
  })

  it('requires an "alg"', async () => {
    const { cryptoKeyPair, jwk } = await WebcryptoKey.generate(['ES256'])
    const { alg: _, ...withoutAlg } = jwk
    expect(() => new WebcryptoKey(withoutAlg as Jwk, cryptoKeyPair)).toThrow(
      'JWK "alg" is required for Webcrypto keys',
    )
  })
})

// WebCrypto cannot verify with a private key
describe('JoseKey on WebCrypto', () => {
  it('verifies the HS256 JWTs of a secret restricted to signing', async () => {
    const key = await JoseKey.fromJWK({
      kty: 'oct',
      k: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString(
        'base64url',
      ),
      alg: 'HS256',
      key_ops: ['sign'],
      kid: 'secret',
    })
    const jwt = await key.createJwt(
      { alg: 'HS256' },
      { iss: 'https://issuer.example' },
    )
    await expect(key.verifyJwt(jwt)).resolves.toHaveProperty(
      'payload.iss',
      'https://issuer.example',
    )
  })

  test.each(['ES256', 'PS256'])(
    'verifies the %s JWTs it signs',
    async (alg) => {
      const key = await JoseKey.generate([alg])
      expect(key.isPrivate).toBe(true)
      const jwt = await key.createJwt(
        { alg },
        { iss: 'https://issuer.example' },
      )
      await expect(key.verifyJwt(jwt)).resolves.toHaveProperty(
        'payload.iss',
        'https://issuer.example',
      )
    },
  )
})
