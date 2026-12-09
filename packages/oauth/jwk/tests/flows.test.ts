import { assert, describe, expect, it, vi } from 'vitest'
import {
  JoseError,
  JwkError,
  JwkNotFoundError,
  JwsNoMatchingKeyError,
  JwtClaimError,
  JwtCreateError,
  type JwtPayloadGetter,
  type Key,
  Keyset,
  decodeJwtUnverified,
} from '@atproto/jwk'
import { DummyKey, dummyJwk } from './_dummy-key.js'

// Building keysets, publishing them, picking keys, and signing and verifying
// JWTs with them. DummyKey stands in for real keys.

const ISSUER = 'https://issuer.example'
const AUDIENCE = 'https://audience.example'
const NOW_S = Math.floor(Date.now() / 1e3)

const es256 = (kid?: string, extra: Record<string, unknown> = {}) =>
  new DummyKey(dummyJwk('P-256', { kid, ...extra }))
const es384 = (kid?: string) => new DummyKey(dummyJwk('P-384', { kid }))
const publicEs256 = (kid?: string) => es256(kid, { d: undefined })
const hs256 = (kid?: string) =>
  new DummyKey(dummyJwk('oct', { kid, alg: 'HS256' }))

const kids = (keys: Iterable<Key>) => Array.from(keys, (k) => k.kid)

describe('building a keyset', () => {
  it('skips empty entries of the iterable', () => {
    expect(new Keyset([es256('a'), undefined, null, false]).size).toBe(1)
  })

  it('keeps the purpose of a Keyset it is built from', () => {
    const keyset = new Keyset([es256('a')], { purpose: 'session' })
    expect(new Keyset(keyset).purpose).toBe('session')
  })

  it('rejects duplicate kids', () => {
    expect(() => new Keyset([es256('a'), es384('a')])).toThrow(JwkError)
    expect(() => new Keyset([es256('a'), es384('a')])).toThrow(
      'Duplicate key: a',
    )
  })
})

describe('publishing a keyset', () => {
  it('serializes as its public JWKS, through a copy', () => {
    const keyset = new Keyset([es256('a'), es384('b')])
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

  it('honors the caller\'s order, given as "prefer"', () => {
    const found = keyset.findPrivateKey({
      usage: 'sign',
      alg: ['ES384', 'ES256'],
      prefer: ['ES384', 'ES256'],
    })
    expect(found.key.kid).toBe('k384')
    expect(found.alg).toBe('ES384')
  })

  it('throws when no key supports the given algorithms', () => {
    expect(() =>
      keyset.findPrivateKey({ usage: 'sign', alg: ['RS256'] }),
    ).toThrow(JwkNotFoundError)
  })
})

describe('signing and verifying', () => {
  const verifyOptions = { typ: 'at+jwt', audience: null }
  const claims = () => ({ iss: ISSUER, exp: NOW_S + 60 })

  it('sets the algorithm and kid of the JWT, and passes them to the payload getter', async () => {
    const keyset = new Keyset([es256('k')])
    const getPayload = vi.fn<JwtPayloadGetter>(async () => claims())

    const jwt = await keyset.createJwt(
      { alg: undefined, typ: 'at+jwt' },
      getPayload,
    )

    const { header, payload } = decodeJwtUnverified(jwt)
    expect(header).toEqual({ typ: 'at+jwt', alg: 'ES256', kid: 'k' })
    expect(payload).toEqual(claims())
    expect(getPayload).toHaveBeenCalledOnce()
    const [protectedHeader, key] = getPayload.mock.calls[0]
    expect(protectedHeader).toEqual(header)
    expect(key).toBe(keyset.get({ kid: 'k' }))
  })

  it('signs with the key of the given kid', async () => {
    const keyset = new Keyset([es256('key-1'), es256('key-2')])
    const jwt = await keyset.createJwt(
      { typ: 'atproto-client-attestation+jwt', kid: 'key-2' },
      claims(),
    )

    expect(decodeJwtUnverified(jwt).header).toEqual({
      typ: 'atproto-client-attestation+jwt',
      alg: 'ES256',
      kid: 'key-2',
    })
    await expect(
      keyset.verifyJwt(jwt, {
        typ: 'atproto-client-attestation+jwt',
        audience: null,
      }),
    ).resolves.toHaveProperty('key.kid', 'key-2')
  })

  it('signs with a secret HS256 key', async () => {
    const keyset = new Keyset([hs256()])
    const jwt = await keyset.createJwt(
      { alg: undefined, typ: 'at+jwt' },
      claims(),
    )
    expect(decodeJwtUnverified(jwt).header.alg).toBe('HS256')
    await expect(keyset.verifyJwt(jwt, verifyOptions)).resolves.toBeDefined()
  })

  it('checks the signature with each candidate key, and the claims once', async () => {
    using verifyJws = vi.spyOn(DummyKey.prototype, 'verifyJws')
    const keyset = new Keyset([es256('k')])
    const jwt = await keyset.createJwt(
      { alg: 'ES256', typ: 'at+jwt' },
      { iss: ISSUER, aud: AUDIENCE, iat: NOW_S },
    )

    const options = {
      typ: 'at+jwt',
      issuer: [ISSUER],
      audience: AUDIENCE,
      maxTokenAge: 900,
    }
    const { key, payload } = await keyset.verifyJwt(jwt, options)
    expect(key.kid).toBe('k')
    expect(payload).toEqual({ iss: ISSUER, aud: AUDIENCE, iat: NOW_S })
    expect(verifyJws).toHaveBeenCalledOnce()

    await expect(
      keyset.verifyJwt(jwt, { ...options, issuer: 'https://other.example' }),
    ).rejects.toSatisfy((err) => {
      assert(err instanceof JwtClaimError)
      expect(err.claim).toBe('iss')
      return true
    })
  })

  it('never verifies with an expired key, even when ignoring the expiration of tokens', async () => {
    const signer = new Keyset([es256('k')])
    const verifier = new Keyset([es256('k', { exp: NOW_S - 60 })])
    const jwt = await signer.createJwt(
      { alg: 'ES256', typ: 'at+jwt' },
      { iss: ISSUER, exp: NOW_S - 120 },
    )

    await expect(
      verifier.verifyJwt(jwt, { ...verifyOptions, ignoreExpiration: true }),
    ).rejects.toBeInstanceOf(JwsNoMatchingKeyError)
    await expect(
      signer.verifyJwt(jwt, { ...verifyOptions, ignoreExpiration: true }),
    ).resolves.toHaveProperty('key.kid', 'k')

    // An infinite tolerance would skip the key's "exp": a caller bug
    await expect(
      verifier.verifyJwt(jwt, { ...verifyOptions, clockTolerance: Infinity }),
    ).rejects.toSatisfy((err) => {
      expect(err).toBeInstanceOf(Error)
      expect(err).not.toBeInstanceOf(JoseError)
      return true
    })
  })

  it('verifies with a public key, which cannot sign', async () => {
    const signer = new Keyset([es256()])
    const verifier = new Keyset([publicEs256()])
    const jwt = await signer.createJwt(
      { alg: 'ES256', typ: 'at+jwt' },
      claims(),
    )

    await expect(
      verifier.verifyJwt(jwt, verifyOptions),
    ).resolves.toHaveProperty('payload.iss', ISSUER)
    await expect(
      verifier.createJwt({ alg: undefined, typ: 'at+jwt' }, claims()),
    ).rejects.toBeInstanceOf(JwtCreateError)
  })
})

describe('JWKs of a key', () => {
  it('include a bare JWK, as put in DPoP proofs', () => {
    const jwk = dummyJwk('P-256', { kid: 'k', key_ops: ['sign'] })
    const { x, y } = jwk as { x: string; y: string }
    expect(new DummyKey(jwk).bareJwk).toStrictEqual({
      crv: 'P-256',
      kty: 'EC',
      x,
      y,
    })
    expect(hs256().bareJwk).toBeUndefined()
  })

  it('include the private JWK, for private keys only', () => {
    expect(es256('k').privateJwk).toEqual(dummyJwk('P-256', { kid: 'k' }))
    expect(publicEs256('k').privateJwk).toBeUndefined()
  })

  it('include the algorithms of the key', () => {
    expect(es256('a').algorithms).toContain('ES256')
    expect(es384('b').algorithms).not.toContain('ES256')
  })
})
