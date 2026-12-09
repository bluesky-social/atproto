import { createSecretKey, generateKeyPairSync, randomBytes } from 'node:crypto'
import { describe, expect, it, test } from 'vitest'
import {
  JwtCreateError,
  JwtExpiredError,
  type JwtPayload,
  Keyset,
} from '@atproto/jwk'
import { importKey } from '@atproto/jwk-node'

// JWTs signed and verified by keysets of real keys

const ISSUER = 'https://issuer.example'
const now = () => Math.floor(Date.now() / 1e3)

// A single HS256 key, without kid
const secretKeyset = () =>
  new Keyset([importKey(createSecretKey(randomBytes(32)), { alg: 'HS256' })])

// Signs with the keyset's preferred algorithm
const signToken = (keyset: Keyset, payload: JwtPayload) =>
  keyset.createJwt({ typ: 'at+jwt' }, async () => ({
    exp: now() + 60,
    ...payload,
    iss: ISSUER,
  }))

describe('access tokens', () => {
  it('are signed and verified with a secret key', async () => {
    const keyset = secretKeyset()
    const jwt = await signToken(keyset, { sub: 'did:plc:alice', iat: now() })

    const { protectedHeader, payload } = await keyset.verifyJwt(jwt, {
      typ: 'at+jwt',
      audience: null,
      issuer: [ISSUER],
    })
    expect(protectedHeader).toEqual({ alg: 'HS256', typ: 'at+jwt' })
    expect(payload).toMatchObject({ iss: ISSUER, sub: 'did:plc:alice' })
  })

  it('are rejected with another issuer or typ', async () => {
    const keyset = secretKeyset()
    const jwt = await signToken(keyset, { sub: 'did:plc:alice' })

    await expect(
      keyset.verifyJwt(jwt, {
        typ: 'at+jwt',
        audience: null,
        issuer: ['https://other'],
      }),
    ).rejects.toThrow()
    await expect(
      keyset.verifyJwt(jwt, {
        typ: 'dpop+jwt',
        audience: null,
        issuer: [ISSUER],
      }),
    ).rejects.toThrow()
  })

  it('are rejected once expired, unless ignoreExpiration is set', async () => {
    const keyset = secretKeyset()
    const jwt = await signToken(keyset, { exp: now() - 60 })

    const options = { typ: 'at+jwt', audience: null, issuer: [ISSUER] }
    await expect(keyset.verifyJwt(jwt, options)).rejects.toBeInstanceOf(
      JwtExpiredError,
    )
    await expect(
      keyset.verifyJwt(jwt, { ...options, ignoreExpiration: true }),
    ).resolves.toHaveProperty('payload.iss', ISSUER)
  })

  test.each([
    { note: 'fresh', age: 0, valid: true },
    { note: 'older than maxTokenAge', age: 1000, valid: false },
  ])('are $note', async ({ age, valid }) => {
    const keyset = secretKeyset()
    const audience = 'https://audience.example'
    const jwt = await signToken(keyset, { aud: audience, iat: now() - age })

    const result = keyset.verifyJwt(jwt, {
      typ: 'at+jwt',
      audience,
      maxTokenAge: 900,
    })
    if (valid) await expect(result).resolves.toBeDefined()
    else await expect(result).rejects.toBeInstanceOf(JwtExpiredError)
  })

  describe('signed with ES256K', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', {
      namedCurve: 'secp256k1',
    })
    const point = publicKey
      .export({ format: 'der', type: 'spki' })
      .subarray(-65)

    test.each([
      {
        note: 'a public KeyObject',
        verifier: () => importKey(publicKey, { alg: 'ES256K' }),
      },
      {
        note: 'a SEC1 point',
        verifier: () => importKey({ format: 'secp256k1-public', key: point }),
      },
    ])('are verified with $note, which cannot sign', async ({ verifier }) => {
      const signer = new Keyset([importKey(privateKey, { alg: 'ES256K' })])
      const verifiers = new Keyset([verifier()])

      const jwt = await signToken(signer, { sub: 'did:plc:alice' })
      await expect(
        verifiers.verifyJwt(jwt, {
          typ: 'at+jwt',
          audience: null,
          issuer: [ISSUER],
        }),
      ).resolves.toHaveProperty('protectedHeader.alg', 'ES256K')
      await expect(signToken(verifiers, {})).rejects.toBeInstanceOf(
        JwtCreateError,
      )
    })
  })
})
