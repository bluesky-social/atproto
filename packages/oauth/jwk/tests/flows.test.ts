import { describe, expect, it, vi } from 'vitest'
import {
  type Jwk,
  JwkError,
  JwtCreateError,
  type JwtPayloadGetter,
  Keyset,
  unsafeDecodeJwt,
} from '@atproto/jwk'
import { DummyKey, dummyJwk } from './_dummy-key.js'

// Building keysets, publishing them, picking keys, and signing and verifying
// JWTs with them. DummyKey stands in for real keys.

const ISSUER = 'https://issuer.example'
const NOW_S = Math.floor(Date.now() / 1e3)

const es256 = (kid?: string, extra: Record<string, unknown> = {}) =>
  new DummyKey(dummyJwk({ kid, ...extra }))
const es384 = (kid?: string) => es256(kid, { crv: 'P-384' })
const publicEs256 = (kid?: string) => es256(kid, { d: undefined })
const hs256 = (kid?: string) =>
  new DummyKey({ kty: 'oct', k: 'k', alg: 'HS256', kid } as Jwk)

const kids = (keys: Iterable<DummyKey>) => Array.from(keys, (k) => k.kid)

describe('building a keyset', () => {
  it('skips empty entries of the iterable', () => {
    expect(new Keyset([es256('a'), undefined, null, false]).size).toBe(1)
  })

  it('keeps the preferred algorithms of a Keyset it is built from', () => {
    const keyset = new Keyset([es256('a')], ['ES384', 'ES256'])
    expect(new Keyset(keyset).preferredSigningAlgorithms).toEqual([
      'ES384',
      'ES256',
    ])
  })

  it('rejects duplicate kids', () => {
    expect(() => new Keyset([es256('a'), es256('a')])).toThrow(
      'Duplicate key: a',
    )
  })
})

describe('publishing a keyset', () => {
  it('serializes as its public JWKS, through a copy', () => {
    const keyset = new Keyset([es256('a'), es256('b')])
    const jwks = keyset.toJSON()
    expect(jwks).toEqual(keyset.publicJwks)
    expect(JSON.parse(JSON.stringify(keyset))).toEqual(jwks)

    jwks.keys.pop()
    expect(keyset.publicJwks.keys).toHaveLength(2)
  })

  it('publishes no secret key', () => {
    expect(new Keyset([hs256('secret')]).publicJwks).toEqual({ keys: [] })
  })

  it('lists its signing keys', () => {
    const keyset = new Keyset([es256('a'), es256(), publicEs256('public')])
    expect(kids(keyset.list({ usage: 'sign' }))).toEqual(['a', undefined])
  })
})

describe('picking a signing key', () => {
  const keyset = new Keyset([es384('k384'), es256('k256')])

  it('lists the keys usable with any of the given algorithms', () => {
    expect(kids(keyset.list({ alg: ['ES256'], usage: 'sign' }))).toEqual([
      'k256',
    ])
    expect(kids(keyset.list({ alg: ['RS256'], usage: 'sign' }))).toEqual([])
  })

  it('picks the preferred algorithm among the given ones', () => {
    const found = keyset.findPrivateKey({
      usage: 'sign',
      alg: ['ES384', 'ES256'],
    })
    expect(found.key.kid).toBe('k256')
    expect(found.alg).toBe('ES256')
  })

  it('picks the algorithm of the key with the given kid', () => {
    const found = keyset.findPrivateKey({
      usage: 'sign',
      kid: 'k384',
      alg: ['ES384', 'ES256'],
    })
    expect(found.key.kid).toBe('k384')
    expect(found.alg).toBe('ES384')
  })

  it('honors preferredSigningAlgorithms', () => {
    const found = new Keyset(keyset, ['ES384', 'ES256']).findPrivateKey({
      usage: 'sign',
      alg: ['ES384', 'ES256'],
    })
    expect(found.key.kid).toBe('k384')
  })

  it('throws when no key supports the given algorithms', () => {
    expect(() =>
      keyset.findPrivateKey({ usage: 'sign', alg: ['RS256'] }),
    ).toThrow(JwkError)
  })
})

describe('signing and verifying', () => {
  it('sets the algorithm and kid of the JWT, and passes them to the payload getter', async () => {
    const keyset = new Keyset([es256('k')])
    const getPayload = vi.fn<JwtPayloadGetter>(async () => ({ iss: ISSUER }))

    const jwt = await keyset.createJwt(
      { alg: undefined, typ: 'at+jwt' },
      getPayload,
    )

    const { header, payload } = unsafeDecodeJwt(jwt)
    expect(header).toEqual({ typ: 'at+jwt', alg: 'ES256', kid: 'k' })
    expect(payload).toEqual({ iss: ISSUER })
    expect(getPayload).toHaveBeenCalledOnce()
    const [protectedHeader, key] = getPayload.mock.calls[0]
    expect(protectedHeader).toEqual(header)
    expect(key).toBe(keyset.get({ kid: 'k' }))
  })

  it('signs with the key of the given kid', async () => {
    const keyset = new Keyset([es256('key-1'), es256('key-2')])
    const jwt = await keyset.createJwt(
      { typ: 'atproto-client-attestation+jwt', kid: 'key-2' },
      { iss: ISSUER },
    )

    expect(unsafeDecodeJwt(jwt).header).toEqual({
      typ: 'atproto-client-attestation+jwt',
      alg: 'ES256',
      kid: 'key-2',
    })
    await expect(keyset.verifyJwt(jwt)).resolves.toHaveProperty(
      'key.kid',
      'key-2',
    )
  })

  it('signs with a secret HS256 key', async () => {
    const keyset = new Keyset([hs256()])
    const jwt = await keyset.createJwt(
      { alg: undefined, typ: 'at+jwt' },
      { iss: ISSUER },
    )
    expect(unsafeDecodeJwt(jwt).header.alg).toBe('HS256')
    await expect(keyset.verifyJwt(jwt)).resolves.toBeDefined()
  })

  it('passes the verify options on to the key', async () => {
    using verifyJwt = vi.spyOn(DummyKey.prototype, 'verifyJwt')
    const keyset = new Keyset([es256('k')])
    const jwt = await keyset.createJwt(
      { alg: 'ES256', typ: 'at+jwt' },
      { iss: ISSUER },
    )

    const options = {
      typ: 'at+jwt',
      issuer: [ISSUER],
      audience: 'https://audience.example',
      maxTokenAge: 900,
    }
    const { key } = await keyset.verifyJwt(jwt, options)
    expect(key.kid).toBe('k')
    expect(verifyJwt).toHaveBeenCalledWith(jwt, options)
  })

  it('verifies with an expired key when clockTolerance is Infinity', async () => {
    const signer = new Keyset([es256('k')])
    const verifier = new Keyset([es256('k', { exp: NOW_S - 60 })])
    const jwt = await signer.createJwt(
      { alg: 'ES256', typ: 'at+jwt' },
      { iss: ISSUER },
    )

    await expect(verifier.verifyJwt(jwt)).rejects.toThrow('No key matched')
    await expect(
      verifier.verifyJwt(jwt, { clockTolerance: Infinity }),
    ).resolves.toHaveProperty('key.kid', 'k')
  })

  it('verifies with a public key, which cannot sign', async () => {
    const signer = new Keyset([es256()])
    const verifier = new Keyset([publicEs256()])
    const jwt = await signer.createJwt(
      { alg: 'ES256', typ: 'at+jwt' },
      { iss: ISSUER },
    )

    await expect(verifier.verifyJwt(jwt)).resolves.toHaveProperty(
      'payload.iss',
      ISSUER,
    )
    await expect(
      verifier.createJwt({ alg: undefined, typ: 'at+jwt' }, { iss: ISSUER }),
    ).rejects.toBeInstanceOf(JwtCreateError)
  })
})

describe('JWKs of a key', () => {
  it('include a bare JWK, as put in DPoP proofs', () => {
    expect(es256('k', { key_ops: ['sign'] }).bareJwk).toStrictEqual({
      kty: 'EC',
      crv: 'P-256',
      x: 'x',
      y: 'y',
    })
    expect(hs256().bareJwk).toBeUndefined()
  })

  it('include the private JWK, for private keys only', () => {
    expect(es256('k').privateJwk).toEqual(dummyJwk({ kid: 'k' }))
    expect(publicEs256('k').privateJwk).toBeUndefined()
  })

  it('include the algorithms of the key', () => {
    expect(es256('a').algorithms).toContain('ES256')
    expect(es384('b').algorithms).not.toContain('ES256')
  })
})
