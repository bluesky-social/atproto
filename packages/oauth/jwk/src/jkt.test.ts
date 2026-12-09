import { createHash } from 'node:crypto'
import { assert, describe, expect, it, test, vi } from 'vitest'
import rfc9964Vectors from '../tests/vectors/rfc/rfc9964-appendix-a1.json' with { type: 'json' }
import {
  ecP256,
  ecSecp256k1,
  ed25519,
  mlDsa44,
  oct,
  rsa2048,
  rsaPrivateMembers,
} from './_jwk-fixtures.test.js'
import { JwkError, JwsSignatureError } from './errors.js'
import { computeJwkThumbprint, extractJktComponents } from './jkt.js'
import type { Jwk } from './jwk.js'
import type { JwsHashAlgorithm } from './jws-algorithms.js'

function nodeDigest(hash: JwsHashAlgorithm, data: Uint8Array): Uint8Array {
  return createHash(hash).update(data).digest()
}

// The members RFC 7638 §3.2 (and RFC 9964 §6) cover, in lexicographic order,
// written out as the JSON the thumbprint hashes
const thumbprintInputs: {
  note: string
  jwk: Record<string, unknown>
  json: string
}[] = [
  {
    note: 'EC',
    jwk: { ...ecP256, d: 'd', kid: 'kid', alg: 'ES256', use: 'sig' },
    json: `{"crv":"P-256","kty":"EC","x":"${ecP256.x}","y":"${ecP256.y}"}`,
  },
  {
    note: 'EC secp256k1',
    jwk: ecSecp256k1,
    json: `{"crv":"secp256k1","kty":"EC","x":"${ecSecp256k1.x}","y":"${ecSecp256k1.y}"}`,
  },
  {
    note: 'OKP',
    jwk: { ...ed25519, alg: 'EdDSA', key_ops: ['verify'] },
    json: `{"crv":"Ed25519","kty":"OKP","x":"${ed25519.x}"}`,
  },
  {
    note: 'RSA',
    jwk: { ...rsa2048, ...rsaPrivateMembers, alg: 'PS256' },
    json: `{"e":"AQAB","kty":"RSA","n":"${rsa2048.n}"}`,
  },
  {
    note: 'oct',
    jwk: { ...oct, alg: 'HS256' },
    json: `{"k":"${oct.k}","kty":"oct"}`,
  },
  {
    note: 'AKP',
    jwk: { ...mlDsa44, priv: 'priv', kid: 'kid' },
    json: `{"alg":"ML-DSA-44","kty":"AKP","pub":"${mlDsa44.pub}"}`,
  },
]

describe(extractJktComponents, () => {
  test.each(thumbprintInputs)('$note', ({ jwk, json }) => {
    const components = extractJktComponents(jwk as Jwk)
    expect(JSON.stringify(components)).toBe(json)
    expect(Object.isFrozen(components)).toBe(true)
  })

  test.each<{ note: string; jwk: Record<string, unknown> }>([
    { note: 'an unknown key type', jwk: { kty: 'XYZ', x: 'x' } },
    { note: 'no key type', jwk: { x: 'x' } },
    { note: 'a missing member', jwk: { kty: 'EC', crv: 'P-256', x: 'x' } },
    { note: 'an empty member', jwk: { kty: 'oct', k: '' } },
    { note: 'a non-string member', jwk: { kty: 'OKP', crv: 'Ed25519', x: 1 } },
  ])('rejects $note', ({ jwk }) => {
    expect(() => extractJktComponents(jwk as Jwk)).toThrow(JwkError)
  })
})

describe(computeJwkThumbprint, () => {
  test.each(thumbprintInputs)('$note', async ({ jwk, json }) => {
    expect(await computeJwkThumbprint(jwk as Jwk, nodeDigest)).toBe(
      createHash('sha256').update(json).digest('base64url'),
    )
  })

  // RFC 9964 Appendix A.1: each key's "kid" is its thumbprint
  test.each(rfc9964Vectors.map(({ jwk }) => ({ note: jwk.alg, jwk })))(
    'RFC 9964 $note',
    async ({ jwk }) => {
      expect(await computeJwkThumbprint(jwk as Jwk, nodeDigest)).toBe(jwk.kid)
    },
  )

  test.each([
    { hash: 'sha256', length: 43 },
    { hash: 'sha384', length: 64 },
    { hash: 'sha512', length: 86 },
  ] as const)('$hash', async ({ hash, length }) => {
    const digest = vi.fn(nodeDigest)
    const jkt = await computeJwkThumbprint(ecP256, digest, hash)
    expect(jkt).toHaveLength(length)
    expect(digest).toHaveBeenCalledExactlyOnceWith(hash, expect.any(Uint8Array))
    expect(Buffer.from(digest.mock.calls[0][1]).toString()).toBe(
      JSON.stringify(extractJktComponents(ecP256)),
    )
  })

  it('accepts an asynchronous digest', async () => {
    expect(
      await computeJwkThumbprint(ecP256, async (hash, data) =>
        nodeDigest(hash, data),
      ),
    ).toBe(await computeJwkThumbprint(ecP256, nodeDigest))
  })

  it('rejects an unknown hash algorithm', async () => {
    await expect(
      computeJwkThumbprint(ecP256, nodeDigest, 'sha1' as JwsHashAlgorithm),
    ).rejects.toThrow(JwkError)
  })

  it('wraps a digest failure in a JwkError', async () => {
    const cause = new TypeError('platform failure')
    await expect(
      computeJwkThumbprint(ecP256, () => {
        throw cause
      }),
    ).rejects.toSatisfy((err) => {
      assert(err instanceof JwkError)
      expect(err.cause).toBe(cause)
      return true
    })
  })

  it('wraps a rejected digest in a JwkError', async () => {
    const cause = new Error('platform failure')
    await expect(
      computeJwkThumbprint(ecP256, async () => Promise.reject(cause)),
    ).rejects.toSatisfy((err) => {
      assert(err instanceof JwkError)
      expect(err.cause).toBe(cause)
      return true
    })
  })

  it('lets a JoseError from the digest through', async () => {
    const error = new JwsSignatureError()
    await expect(
      computeJwkThumbprint(ecP256, () => {
        throw error
      }),
    ).rejects.toBe(error)
  })

  it('rejects a digest that returns no bytes', async () => {
    await expect(
      computeJwkThumbprint(ecP256, () => 'digest' as unknown as Uint8Array),
    ).rejects.toThrow(JwkError)
  })

  it('rejects non-ASCII members', async () => {
    await expect(
      computeJwkThumbprint({ ...oct, k: 'é' } as Jwk, nodeDigest),
    ).rejects.toThrow(JwkError)
  })
})
