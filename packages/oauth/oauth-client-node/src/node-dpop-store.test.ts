import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { assert, describe, expect, it, test, vi } from 'vitest'
import {
  type Jwk,
  JwkError,
  type JwsAlgorithm,
  type Key,
  verifyJwtWithEmbeddedJwk,
} from '@atproto/jwk'
import type * as jwkNode from '@atproto/jwk-node'
import { generateKey, importKey, jwkPlatform } from '@atproto/jwk-node'
import type { SimpleStore } from '@atproto-labs/simple-store'
// Private DPoP JWKs as @atproto/jwk-jose stored them (jose 5.3.0
// `exportJWK`), with their thumbprints as jose 5 computes them.
import jose5Jwks from './_jose5-dpop-jwks.json' with { type: 'json' }
import { toDpopKeyStore } from './node-dpop-store.js'

vi.mock('@atproto/jwk-node', async (importOriginal) => {
  const actual = await importOriginal<typeof jwkNode>()
  return { ...actual, importKey: vi.fn(actual.importKey) }
})

const ISSUER = 'https://issuer.example'
const INVALID_JWK = { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'd' }
const now = () => Math.floor(Date.now() / 1e3)

type Value = { iss: string; dpopKey: Key }
type SavedValue = { iss: string; dpopJwk: Jwk }

/** Stores values as JSON, as a database would. */
class JsonStore implements SimpleStore<string, SavedValue> {
  readonly values = new Map<string, string>()

  get = async (key: string) => {
    const json = this.values.get(key)
    return json === undefined ? undefined : (JSON.parse(json) as SavedValue)
  }

  set = async (key: string, value: SavedValue) => {
    this.values.set(key, JSON.stringify(value))
  }

  del = async (key: string) => {
    this.values.delete(key)
  }
}

function createStores() {
  const saved = new JsonStore()
  const store = toDpopKeyStore<string, Value>(saved)
  return { saved, store }
}

async function load(store: SimpleStore<string, Value>, sub: string) {
  const value = await store.get(sub)
  assert(value, `no value for ${sub}`)
  return value.dpopKey
}

/** A DPoP proof (RFC 9449 §4.2) */
function proof(key: Key, alg: JwsAlgorithm = 'ES256') {
  return key.createJwt(
    { alg, typ: 'dpop+jwt', jwk: key.bareJwk },
    {
      iat: now(),
      jti: randomUUID(),
      htm: 'POST',
      htu: `${ISSUER}/oauth/token`,
    },
  )
}

function verifyProof(token: string, alg: JwsAlgorithm = 'ES256') {
  return verifyJwtWithEmbeddedJwk(token, {
    platform: jwkPlatform,
    algorithms: [alg],
    typ: 'dpop+jwt',
    maxTokenAge: 60,
  })
}

function generateP256Jwk(): Jwk {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return privateKey.export({ format: 'jwk' }) as Jwk
}

describe(toDpopKeyStore, () => {
  it('stores the private JWK of the key, and the other members', async () => {
    const { saved, store } = createStores()
    const key = await generateKey(['ES256'])

    await store.set('sub', { iss: ISSUER, dpopKey: key })

    expect(await saved.get('sub')).toEqual({
      iss: ISSUER,
      dpopJwk: key.privateJwk,
    })
    expect(key.privateJwk).toMatchObject({ kty: 'EC', alg: 'ES256' })
    expect(key.privateJwk).toHaveProperty('d')
  })

  it('refuses a key without a private JWK', async () => {
    const { saved, store } = createStores()
    const key = await generateKey(['ES256'])
    assert(key.publicJwk)
    const publicKey = importKey(key.publicJwk)

    await expect(
      store.set('sub', { iss: ISSUER, dpopKey: publicKey }),
    ).rejects.toThrow('Private DPoP JWK is missing.')
    expect(saved.values.size).toBe(0)
  })

  it('returns undefined for a missing value', async () => {
    const { store } = createStores()
    expect(await store.get('missing')).toBeUndefined()
  })

  it('deletes values', async () => {
    const { saved, store } = createStores()
    await store.set('sub', {
      iss: ISSUER,
      dpopKey: await generateKey(['ES256']),
    })

    await store.del('sub')
    expect(saved.values.size).toBe(0)
    expect(await store.get('sub')).toBeUndefined()
  })

  describe('keys stored by older releases', () => {
    test.each(jose5Jwks)('$note', async ({ jwk, jkt, algorithms }) => {
      const { saved, store } = createStores()
      await saved.set('sub', { iss: ISSUER, dpopJwk: jwk as Jwk })

      const value = await store.get('sub')
      assert(value)
      expect(value.iss).toBe(ISSUER)

      const key = value.dpopKey
      expect(key.isPrivate).toBe(true)
      expect(key.alg).toBeUndefined()
      expect(key.algorithms).toEqual(algorithms)
      // The thumbprint bound to the session's tokens is unchanged
      expect(await key.deriveJwkThumbprint()).toBe(jkt)

      for (const alg of key.algorithms) {
        const result = await verifyProof(await proof(key, alg), alg)
        expect(result.protectedHeader.alg).toBe(alg)
        expect(result.jkt).toBe(jkt)
      }
    })

    it('reads a legacy "use" as "key_ops", with one warning', async () => {
      using emitWarning = vi
        .spyOn(process, 'emitWarning')
        .mockImplementation(() => {})
      const p256 = jose5Jwks.find((row) => row.note === 'bare P-256')
      assert(p256)

      const { saved, store } = createStores()
      const dpopJwk = { ...p256.jwk, use: 'sig' } as Jwk
      await saved.set('sub', { iss: ISSUER, dpopJwk })

      const key = await load(store, 'sub')
      expect(key.use).toBeUndefined()
      expect(key.keyOps).toEqual(['sign'])
      expect(key.algorithms).toEqual(['ES256'])
      expect(emitWarning).toHaveBeenCalledOnce()
      expect(emitWarning.mock.calls[0][1]).toMatchObject({
        code: 'ATPROTO_JWK_PRIVATE_USE',
      })

      const result = await verifyProof(await proof(key))
      expect(result.jkt).toBe(p256.jkt)
    })
  })

  test.each([
    { note: 'an invalid JWK', dpopJwk: INVALID_JWK },
    { note: 'no JWK', dpopJwk: undefined },
  ])('fails with a JwkError on $note', async ({ dpopJwk }) => {
    // The client deletes a session whose key fails with a JwkError
    const { saved, store } = createStores()
    saved.values.set('sub', JSON.stringify({ iss: ISSUER, dpopJwk }))

    await expect(store.get('sub')).rejects.toBeInstanceOf(JwkError)
  })

  describe('cache', () => {
    it('returns the same key for the same JWK', async () => {
      vi.mocked(importKey).mockClear()
      const { saved, store } = createStores()
      const jwk = generateP256Jwk()
      const reversed = Object.fromEntries(Object.entries(jwk).reverse()) as Jwk
      await saved.set('a', { iss: ISSUER, dpopJwk: jwk })
      await saved.set('b', { iss: ISSUER, dpopJwk: reversed })

      const key = await load(store, 'a')
      expect(await load(store, 'a')).toBe(key)
      // Whatever the order of its members
      expect(await load(store, 'b')).toBe(key)
      // Shared by every store
      const other = createStores()
      await other.saved.set('c', { iss: ISSUER, dpopJwk: jwk })
      expect(await load(other.store, 'c')).toBe(key)
      expect(importKey).toHaveBeenCalledOnce()
    })

    it('does not mix up different JWKs', async () => {
      const { saved, store } = createStores()
      const jwk = generateP256Jwk()
      await saved.set('a', { iss: ISSUER, dpopJwk: jwk })
      await saved.set('b', { iss: ISSUER, dpopJwk: { ...jwk, kid: 'b' } })

      const a = await load(store, 'a')
      const b = await load(store, 'b')
      expect(b).not.toBe(a)
      expect(a.kid).toBeUndefined()
      expect(b.kid).toBe('b')
    })

    it('does not cache failures', async () => {
      const { saved, store } = createStores()
      await saved.set('sub', { iss: ISSUER, dpopJwk: INVALID_JWK as Jwk })
      vi.mocked(importKey).mockClear()

      await expect(store.get('sub')).rejects.toBeInstanceOf(JwkError)
      await expect(store.get('sub')).rejects.toBeInstanceOf(JwkError)
      expect(importKey).toHaveBeenCalledTimes(2)
    })

    // importKey accepts these, but they are not JSON data: JSON.stringify
    // turns every KeyObject into {}, and bytes into an object
    test.each([
      {
        note: 'KeyObjects',
        dpopJwk: () =>
          generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey,
      },
      {
        note: 'raw secp256k1 keys',
        dpopJwk: () => ({ format: 'secp256k1-private', key: randomBytes(32) }),
      },
    ])('rejects $note, and never mixes them up', async ({ dpopJwk }) => {
      // A store that returns values as they were set, whatever their type
      const values = new Map<string, unknown>()
      const store = toDpopKeyStore<string, Value>({
        get: async (sub) => values.get(sub) as SavedValue | undefined,
        set: async (sub, value) => void values.set(sub, value),
        del: async (sub) => void values.delete(sub),
      })
      values.set('a', { iss: ISSUER, dpopJwk: dpopJwk() })
      values.set('b', { iss: ISSUER, dpopJwk: dpopJwk() })

      await expect(store.get('a')).rejects.toBeInstanceOf(JwkError)
      await expect(store.get('b')).rejects.toBeInstanceOf(JwkError)
    })

    it('keeps the 1024 most recently used keys', async () => {
      const { saved, store } = createStores()
      const subs = Array.from({ length: 1025 }, (_, i) => `sub-${i}`)
      for (const sub of subs) {
        await saved.set(sub, { iss: ISSUER, dpopJwk: generateP256Jwk() })
      }

      const keys: Key[] = []
      for (const sub of subs.slice(0, 1024)) keys.push(await load(store, sub))

      // sub-0 is used again, so sub-1 is now the least recently used
      expect(await load(store, 'sub-0')).toBe(keys[0])
      await load(store, 'sub-1024')

      expect(await load(store, 'sub-0')).toBe(keys[0])
      expect(await load(store, 'sub-2')).toBe(keys[2])
      const reloaded = await load(store, 'sub-1')
      expect(reloaded).not.toBe(keys[1])
      expect(reloaded.bareJwk).toEqual(keys[1].bareJwk)
    })
  })
})

describe('DPoP keys', () => {
  it('make proofs that verify with their embedded JWK', async () => {
    const key = await generateKey(['ES256'])
    expect(key.algorithms).toEqual(['ES256'])

    const { protectedHeader, jwk, jkt } = await verifyProof(await proof(key))
    expect(protectedHeader.jwk).toEqual(key.bareJwk)
    expect(protectedHeader.jwk).not.toHaveProperty('d')
    expect(jwk).toEqual(key.bareJwk)
    expect(jkt).toBe(await key.deriveJwkThumbprint())
  })

  it('are restored from their stored private JWK', async () => {
    const { saved, store } = createStores()
    const key = await generateKey(['ES256'])
    await store.set('sub', { iss: ISSUER, dpopKey: key })
    expect(saved.values.get('sub')).toBe(
      JSON.stringify({ iss: ISSUER, dpopJwk: key.privateJwk }),
    )

    const restored = await load(store, 'sub')
    expect(restored.bareJwk).toEqual(key.bareJwk)
    expect(restored.algorithms).toEqual(['ES256'])

    const { jkt } = await verifyProof(await proof(restored))
    expect(jkt).toBe(await key.deriveJwkThumbprint())
  })
})
