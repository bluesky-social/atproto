import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it, test, vi } from 'vitest'
import { type Jwk, Keyset } from '@atproto/jwk'
import { JoseKey } from './jose-key.js'

// The members that hold private key material, in any key type.
const PRIVATE_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k']

const algorithms = [
  { alg: 'RS256', publicMembers: ['n', 'e'] },
  { alg: 'PS256', publicMembers: ['n', 'e'] },
  { alg: 'ES256', publicMembers: ['crv', 'x', 'y'] },
  { alg: 'EdDSA', publicMembers: ['crv', 'x'] },
]

describe('JoseKey publicJwk', () => {
  test.each(algorithms)('$alg', async ({ alg, publicMembers }) => {
    const key = await JoseKey.generate([alg], 'kid')
    const privateJwk: Record<string, unknown> = { ...key.privateJwk }

    expect(privateJwk).toHaveProperty('d')
    expect(key.publicJwk).toStrictEqual({
      kty: privateJwk.kty,
      kid: 'kid',
      key_ops: ['verify', 'encrypt', 'wrapKey'],
      ...Object.fromEntries(
        publicMembers.map((name) => [name, privateJwk[name]]),
      ),
    })
  })

  it('leaves out the prime factors of RSA keys', async () => {
    const key = await JoseKey.generate(['RS256'], 'kid')

    // The private JWK holds every RSA private member...
    expect(key.privateJwk).toEqual(
      expect.objectContaining({
        d: expect.any(String),
        p: expect.any(String),
        q: expect.any(String),
        dp: expect.any(String),
        dq: expect.any(String),
        qi: expect.any(String),
      }),
    )

    // ...and none of them is published
    const keyset = new Keyset([key])
    for (const jwk of [key.publicJwk, ...keyset.publicJwks.keys]) {
      for (const name of PRIVATE_MEMBERS) {
        expect(jwk).not.toHaveProperty(name)
      }
    }
  })

  it('treats a JWK with RSA prime factors but no "d" as private', async () => {
    const rsaKey = await JoseKey.generate(['RS256'], 'kid')
    const { d: _, ...jwk }: Record<string, unknown> = { ...rsaKey.privateJwk }
    const key = await JoseKey.fromJWK(jwk)

    expect(key.isPrivate).toBe(true)
    for (const name of PRIVATE_MEMBERS) {
      expect(key.publicJwk).not.toHaveProperty(name)
    }
  })
})

describe('JoseKey jwk', () => {
  it('is not affected by later changes to the JWK it was created with', async () => {
    const { publicJwk } = await JoseKey.generate(['ES256'], 'kid')
    const jwk: Record<string, unknown> = { ...publicJwk }
    const key = new JoseKey(jwk as Jwk)
    expect(key.isPrivate).toBe(false)

    jwk.d = 'd'
    expect(key.jwk).not.toHaveProperty('d')
    expect(key.publicJwk).not.toHaveProperty('d')
    expect(() => {
      ;(key.jwk as Record<string, unknown>).d = 'd'
    }).toThrow(TypeError)
  })

  test.each(algorithms)('$alg signs and verifies', async ({ alg }) => {
    const key = await JoseKey.generate([alg], 'kid')
    const jwt = await key.createJwt({ alg }, { iss: 'https://example.com' })
    const { payload } = await key.verifyJwt(jwt)
    expect(payload.iss).toBe('https://example.com')
  })

  it('signs with an Ed25519 key imported from PKCS#8', async () => {
    const pem = generateKeyPairSync('ed25519')
      .privateKey.export({ format: 'pem', type: 'pkcs8' })
      .toString()
    const key = await JoseKey.fromImportable(pem, 'kid')
    expect(key.algorithms).toEqual(['EdDSA'])

    const jwt = await key.createJwt({ alg: 'EdDSA' }, { iss: 'https://iss' })
    const { payload } = await key.verifyJwt(jwt)
    expect(payload.iss).toBe('https://iss')
  })

  it('signs with a private JWK that has a legacy "use" and no "alg"', async () => {
    using warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { privateJwk } = await JoseKey.generate(['ES256'], 'kid')
    expect(privateJwk).not.toHaveProperty('alg')

    // Turned into key_ops: ['sign'] (with a deprecation warning)
    const key = await JoseKey.fromJWK({ ...privateJwk, use: 'sig' })
    expect(warn).toHaveBeenCalledOnce()
    expect(key.keyOps).toEqual(['sign'])
    expect(key.algorithms).toEqual(['ES256'])

    const jwt = await key.createJwt({ alg: 'ES256' }, { iss: 'https://iss' })
    const { payload } = await key.verifyJwt(jwt)
    expect(payload.iss).toBe('https://iss')
  })
})
