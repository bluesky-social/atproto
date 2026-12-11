import {
  createSecretKey,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
} from 'node:crypto'
import {
  EmbeddedJWK,
  calculateJwkThumbprint,
  createLocalJWKSet,
  jwtVerify,
} from 'jose'
import { describe, expect, it, test } from 'vitest'
import { type JwtPayload, Keyset } from '@atproto/jwk'
import { JoseKey } from '@atproto/jwk-jose'

// JWTs signed by keysets of real keys, and checked with jose as relying
// parties check them.

const ISSUER = 'https://issuer.example'
const CLIENT_ID = 'https://client.example/client-metadata.json'
const now = () => Math.floor(Date.now() / 1e3)

// A single HS256 key, without kid
const secretKeyset = async () =>
  new Keyset([
    await JoseKey.fromKeyLike(
      createSecretKey(randomBytes(32)),
      undefined,
      'HS256',
    ),
  ])

// Signs with the keyset's preferred algorithm
const signToken = (keyset: Keyset, payload: JwtPayload) =>
  keyset.createJwt({ alg: undefined, typ: 'at+jwt' }, async () => ({
    ...payload,
    iss: ISSUER,
  }))

describe('access tokens', () => {
  it('are signed and verified with a secret key', async () => {
    const keyset = await secretKeyset()
    const jwt = await signToken(keyset, { sub: 'did:plc:alice', iat: now() })

    const { protectedHeader, payload } = await keyset.verifyJwt(jwt, {
      typ: 'at+jwt',
      issuer: [ISSUER],
    })
    expect(protectedHeader).toEqual({ alg: 'HS256', typ: 'at+jwt' })
    expect(payload).toMatchObject({ iss: ISSUER, sub: 'did:plc:alice' })
  })

  it('are rejected with another issuer or typ', async () => {
    const keyset = await secretKeyset()
    const jwt = await signToken(keyset, { sub: 'did:plc:alice' })

    await expect(
      keyset.verifyJwt(jwt, { typ: 'at+jwt', issuer: ['https://other'] }),
    ).rejects.toThrow()
    await expect(
      keyset.verifyJwt(jwt, { typ: 'dpop+jwt', issuer: [ISSUER] }),
    ).rejects.toThrow()
  })

  it('are rejected once expired, unless clockTolerance is Infinity', async () => {
    const keyset = await secretKeyset()
    const jwt = await signToken(keyset, { exp: now() - 60 })

    const options = { typ: 'at+jwt', issuer: [ISSUER] }
    await expect(keyset.verifyJwt(jwt, options)).rejects.toThrow()
    await expect(
      keyset.verifyJwt(jwt, { ...options, clockTolerance: Infinity }),
    ).resolves.toHaveProperty('payload.iss', ISSUER)
  })

  test.each([
    { note: 'fresh', age: 0, valid: true },
    { note: 'older than maxTokenAge', age: 1000, valid: false },
  ])('are $note', async ({ age, valid }) => {
    const keyset = await secretKeyset()
    const audience = 'https://audience.example'
    const jwt = await signToken(keyset, { aud: audience, iat: now() - age })

    const result = keyset.verifyJwt(jwt, {
      typ: 'at+jwt',
      audience,
      maxTokenAge: 900,
    })
    if (valid) await expect(result).resolves.toBeDefined()
    else await expect(result).rejects.toThrow()
  })

  it('are verified with an ES256K public key, which cannot sign', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', {
      namedCurve: 'secp256k1',
    })
    const signer = new Keyset([
      await JoseKey.fromKeyLike(privateKey, undefined, 'ES256K'),
    ])
    const verifier = new Keyset([
      await JoseKey.fromKeyLike(publicKey, undefined, 'ES256K'),
    ])

    const jwt = await signToken(signer, { sub: 'did:plc:alice' })
    await expect(
      verifier.verifyJwt(jwt, { typ: 'at+jwt', issuer: [ISSUER] }),
    ).resolves.toHaveProperty('protectedHeader.alg', 'ES256K')
    await expect(signToken(verifier, {})).rejects.toThrow()
  })
})

describe('client assertions', () => {
  test.each(['ES256', 'RS256'])(
    'signed with %s verify against the published JWKS',
    async (alg) => {
      const keyset = new Keyset([await JoseKey.generate([alg], 'key-1')])

      // Negotiate private_key_jwt, then sign the assertion
      const [key] = keyset.list({ alg: [alg], usage: 'sign' })
      const found = keyset.findPrivateKey({
        usage: 'sign',
        kid: key.kid,
        alg: [alg],
      })
      const jwt = await found.key.createJwt(
        { alg: found.alg },
        {
          iss: CLIENT_ID,
          sub: CLIENT_ID,
          aud: ISSUER,
          jti: randomUUID(),
          iat: now(),
          exp: now() + 60,
        },
      )

      // Verify it against the client's JWKS, as served or as inlined in its
      // metadata
      const served = JSON.parse(JSON.stringify(keyset.publicJwks))
      for (const jwks of [served, keyset.toJSON()]) {
        const { protectedHeader } = await jwtVerify(
          jwt,
          createLocalJWKSet(jwks),
          { issuer: CLIENT_ID, audience: ISSUER },
        )
        expect(protectedHeader).toEqual({ alg, kid: 'key-1' })
      }
    },
  )
})

describe('DPoP keys', () => {
  const proof = (key: JoseKey) =>
    key.createJwt(
      { alg: 'ES256', typ: 'dpop+jwt', jwk: key.bareJwk },
      {
        iat: now(),
        jti: randomUUID(),
        htm: 'POST',
        htu: `${ISSUER}/oauth/token`,
      },
    )

  it('make proofs that verify with their embedded JWK', async () => {
    const key = await JoseKey.generate(['ES256'])
    expect(key.algorithms).toContain('ES256')

    const { protectedHeader } = await jwtVerify(await proof(key), EmbeddedJWK, {
      typ: 'dpop+jwt',
    })
    expect(protectedHeader.jwk).toEqual(key.bareJwk)
    expect(protectedHeader.jwk).not.toHaveProperty('d')
    expect(await calculateJwkThumbprint(protectedHeader.jwk!)).toBe(
      await key.deriveJwkThumbprint(),
    )
  })

  it('are restored from their stored private JWK', async () => {
    const key = await JoseKey.generate(['ES256'])
    const stored = JSON.parse(JSON.stringify(key.privateJwk))
    const restored = await JoseKey.fromJWK(stored)

    expect(restored.bareJwk).toEqual(key.bareJwk)
    const { protectedHeader } = await jwtVerify(
      await proof(restored),
      EmbeddedJWK,
    )
    expect(await calculateJwkThumbprint(protectedHeader.jwk!)).toBe(
      await key.deriveJwkThumbprint(),
    )
  })
})
