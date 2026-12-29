import { describe, expect, it } from 'vitest'
import { ERR_JWKS_NO_MATCHING_KEY, Keyset } from '@atproto/jwk'
import { DummyKey, dummyJwk } from './_dummy-key.js'

const NOW = new Date('2026-01-01T00:00:00Z')
const NOW_S = NOW.getTime() / 1e3

const key = (kid: string, extra: Record<string, unknown> = {}) =>
  new DummyKey(dummyJwk({ kid, ...extra }))

const keyset = new Keyset([
  key('active'),
  key('revoked', { revoked: { revoked_at: NOW_S } }),
  key('expired', { exp: NOW_S - 10 }),
  key('future', { nbf: NOW_S + 10 }),
])

const kids = (keys: Iterable<DummyKey>) => Array.from(keys, (k) => k.kid)

describe(Keyset, () => {
  describe('list', () => {
    it('only lists active keys', () => {
      expect(kids(keyset.list({ currentDate: NOW }))).toEqual(['active'])
    })

    it('lists revoked keys with allowRevoked', () => {
      expect(
        kids(keyset.list({ currentDate: NOW, allowRevoked: true })),
      ).toEqual(['active', 'revoked'])
    })

    it('applies clockTolerance in seconds', () => {
      expect(
        kids(keyset.list({ currentDate: NOW, clockTolerance: 10 })),
      ).toEqual(['active', 'future'])
      expect(
        kids(keyset.list({ currentDate: NOW, clockTolerance: 11 })),
      ).toEqual(['active', 'expired', 'future'])
    })

    it('lists every key with allowRevoked and an infinite tolerance', () => {
      expect(
        kids(keyset.list({ allowRevoked: true, clockTolerance: Infinity })),
      ).toEqual(['active', 'revoked', 'expired', 'future'])
    })

    it('filters by kid, alg and usage', () => {
      const options = { currentDate: NOW, clockTolerance: 11 }
      expect(kids(keyset.list({ ...options, kid: 'future' }))).toEqual([
        'future',
      ])
      expect(kids(keyset.list({ ...options, alg: 'RS256' }))).toEqual([])
      expect(kids(keyset.list({ ...options, usage: 'sign' }))).toEqual([
        'active',
        'expired',
        'future',
      ])
    })
  })

  describe('find and get', () => {
    it('do not return an inactive key', () => {
      expect(keyset.find({ kid: 'revoked', currentDate: NOW })).toBeUndefined()
      expect(() => keyset.get({ kid: 'revoked', currentDate: NOW })).toThrow(
        'Key not found revoked',
      )
    })

    it('return an inactive key when allowed', () => {
      const options = { kid: 'revoked', allowRevoked: true, currentDate: NOW }
      expect(keyset.find(options)?.kid).toBe('revoked')
      expect(keyset.get(options).kid).toBe('revoked')
    })
  })

  describe('findPrivateKey', () => {
    it('returns an active key and its algorithm', () => {
      const found = keyset.findPrivateKey({
        usage: 'sign',
        alg: 'ES256',
        currentDate: NOW,
      })
      expect(found.key.kid).toBe('active')
      expect(found.alg).toBe('ES256')
    })

    it('does not return an inactive key', () => {
      expect(() =>
        keyset.findPrivateKey({
          usage: 'sign',
          kid: 'expired',
          currentDate: NOW,
        }),
      ).toThrow('No private key found for expired')
    })
  })

  describe('createJwt and verifyJwt', () => {
    it('sign and verify with an active key', async () => {
      const jwt = await keyset.createJwt(
        { alg: 'ES256' },
        { iss: 'https://iss' },
      )
      const { key, payload } = await keyset.verifyJwt(jwt)
      expect(key.kid).toBe('active')
      expect(payload.iss).toBe('https://iss')
    })

    it('does not verify with a revoked key, unless allowed', async () => {
      const signer = new Keyset([key('k')])
      const verifier = new Keyset([
        key('k', { revoked: { revoked_at: NOW_S } }),
      ])
      const jwt = await signer.createJwt(
        { alg: 'ES256' },
        { iss: 'https://iss' },
      )

      await expect(verifier.verifyJwt(jwt)).rejects.toSatisfy((err) => {
        expect(err).toHaveProperty('code', ERR_JWKS_NO_MATCHING_KEY)
        return true
      })
      await expect(
        verifier.verifyJwt(jwt, { allowRevoked: true }),
      ).resolves.toHaveProperty('key.kid', 'k')
    })

    it('applies clockTolerance in seconds to the keys', async () => {
      const signer = new Keyset([key('k')])
      const verifier = new Keyset([key('k', { exp: NOW_S - 10 })])
      const jwt = await signer.createJwt(
        { alg: 'ES256' },
        { iss: 'https://iss' },
      )

      await expect(
        verifier.verifyJwt(jwt, { currentDate: NOW }),
      ).rejects.toThrow('No key matched')
      await expect(
        verifier.verifyJwt(jwt, { currentDate: NOW, clockTolerance: 30 }),
      ).resolves.toHaveProperty('key.kid', 'k')
    })
  })

  it('caches its derived values', () => {
    expect(keyset.publicJwks).toBe(keyset.publicJwks)
    expect(keyset.publicJwks.keys).toHaveLength(4)
    for (const jwk of keyset.publicJwks.keys)
      expect(jwk).not.toHaveProperty('d')
  })
})
