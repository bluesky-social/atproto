import { assert, describe, expect, it, test, vi } from 'vitest'
import {
  JoseError,
  JwkError,
  JwkNotFoundError,
  JwsAlgorithmNotAllowedError,
  type JwsAlgorithmSelection,
  JwsInvalidError,
  type JwsKeyPurpose,
  JwsNoMatchingKeyError,
  JwsSignatureError,
  JwtCreateError,
  JwtExpiredError,
  JwtVerifyError,
  type Key,
  Keyset,
  type KeysetSignHeader,
  decodeJwtHeaderUnverified,
} from '@atproto/jwk'
import {
  DummyKey,
  type DummyKeyType,
  NativeKey,
  NonBooleanKey,
  dummyJwk,
  signatureOf,
  thrown,
  withSignature,
} from './_dummy-key.js'

const NOW = new Date('2026-01-01T00:00:00Z')
const NOW_S = NOW.getTime() / 1e3
const VERIFY = { typ: null, audience: null, currentDate: NOW }
const claims = () => ({ iss: 'https://iss', exp: NOW_S + 60 })

const key = (
  kid: string,
  extra: Record<string, unknown> = {},
  type: DummyKeyType = 'P-256',
) => new DummyKey(dummyJwk(type, { kid, ...extra }))

/** Distinct keys without "kid" */
const anonymousKeys = (count: number) =>
  Array.from(
    { length: count },
    (_, i) => new DummyKey(dummyJwk('P-256', {}, `anonymous-${i}`)),
  )

const keyset = new Keyset([
  key('active'),
  key('revoked', { revoked: { revoked_at: NOW_S } }),
  key('expired', { exp: NOW_S - 10 }),
  key('future', { nbf: NOW_S + 10 }),
])

const kids = (keys: Iterable<Key>) => Array.from(keys, (k) => k.kid)

describe(Keyset, () => {
  describe('constructor', () => {
    it('uses the "long-term" purpose by default', () => {
      expect(new Keyset([]).purpose).toBe('long-term')
      expect(new Keyset([], { purpose: 'session' }).purpose).toBe('session')
    })

    test.each([
      { note: 'an unknown purpose', options: { purpose: 'short-term' } },
      { note: 'maxCandidates: 0', options: { maxCandidates: 0 } },
      { note: 'a negative maxCandidates', options: { maxCandidates: -1 } },
      { note: 'a fractional maxCandidates', options: { maxCandidates: 1.5 } },
      { note: 'maxCandidates: NaN', options: { maxCandidates: NaN } },
      { note: 'maxCandidates: Infinity', options: { maxCandidates: Infinity } },
      { note: 'a string maxCandidates', options: { maxCandidates: '4' } },
    ])('throws a plain Error with $note', ({ options }) => {
      const err = thrown(() => new Keyset([], options as never))
      expect(err).toBeInstanceOf(Error)
      expect(err).not.toBeInstanceOf(JoseError)
      expect(err).not.toBeInstanceOf(TypeError)
    })

    it('rejects duplicate kids', () => {
      expect(() => new Keyset([key('a'), key('a', {}, 'P-384')])).toThrow(
        JwkError,
      )
    })

    it('inherits the options of the Keyset it is built from', async () => {
      const keys = anonymousKeys(6)
      const token = await keys[5].createJwt({ alg: 'ES256' }, claims())
      const source = new Keyset(keys, { purpose: 'session', maxCandidates: 6 })

      const copy = new Keyset(source)
      expect(copy.purpose).toBe('session')
      await expect(copy.verifyJwt(token, VERIFY)).resolves.toHaveProperty(
        'key',
        keys[5],
      )

      const overridden = new Keyset(source, { maxCandidates: 4 })
      expect(overridden.purpose).toBe('session')
      await expect(overridden.verifyJwt(token, VERIFY)).rejects.toBeInstanceOf(
        JwsSignatureError,
      )
      expect(new Keyset(source, { purpose: 'long-term' }).purpose).toBe(
        'long-term',
      )
    })

    it('does not inherit from a plain iterable of keys', () => {
      const source = new Keyset([key('a')], { purpose: 'session' })
      expect(new Keyset(source.list({})).purpose).toBe('long-term')
    })
  })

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
        JwkNotFoundError,
      )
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
      ).toThrow(JwkNotFoundError)
    })

    it('does not return a public key', () => {
      const publicKeys = new Keyset([key('public', { d: undefined })])
      expect(() => publicKeys.findPrivateKey({ usage: 'sign' })).toThrow(
        JwkNotFoundError,
      )
    })

    it('takes a string "alg" as one algorithm, not a list of characters', () => {
      const found = new Keyset([key('k')]).findPrivateKey({
        usage: 'sign',
        alg: 'ES256',
      })
      expect(found.alg).toBe('ES256')
    })

    it('picks the first key, in keyset order, that supports the algorithm', () => {
      const keys = new Keyset([key('a', {}, 'P-384'), key('b'), key('c')])
      expect(keys.findPrivateKey({ usage: 'sign' }).key.kid).toBe('b')
    })

    test.each([
      {
        note: 'a "prefer" entry',
        options: { prefer: ['ES384'] },
        alg: 'ES384',
      },
      {
        note: '"alg" and "prefer"',
        options: { alg: ['ES384', 'ES256'], prefer: ['ES384', 'ES256'] },
        alg: 'ES384',
      },
      {
        note: '"alg" without "prefer"',
        options: { alg: ['ES384', 'ES256'] },
        alg: 'ES256',
      },
      {
        note: 'an unavailable "prefer" entry, which never filters',
        options: { prefer: ['RS256'] },
        alg: 'ES256',
      },
    ])('negotiates once across keys, with $note', ({ options, alg }) => {
      const keys = new Keyset([key('k384', {}, 'P-384'), key('k256')])
      const found = keys.findPrivateKey({ usage: 'sign', ...options })
      expect(found.alg).toBe(alg)
      expect(found.key.algorithms).toContain(alg)
    })
  })

  // Precedence: short: 'require' (the only filter) > prefer > short: 'prefer' >
  // purpose table. Keys are named after their type.
  describe('algorithm ranking', () => {
    type Row = {
      note: string
      types: DummyKeyType[]
      purpose?: JwsKeyPurpose
      header?: KeysetSignHeader
      selection?: JwsAlgorithmSelection
      alg: string
    }

    const rows: Row[] = [
      {
        note: 'ML-DSA first, for long-term keys',
        types: ['ML-DSA-44', 'P-256'],
        alg: 'ML-DSA-44',
      },
      {
        note: 'ML-DSA first, whatever the keyset order',
        types: ['P-256', 'ML-DSA-44'],
        alg: 'ML-DSA-44',
      },
      {
        note: 'the smallest ML-DSA level first',
        types: ['ML-DSA-87', 'ML-DSA-65', 'ML-DSA-44'],
        alg: 'ML-DSA-44',
      },
      {
        note: 'short algorithms first, with short: "prefer"',
        types: ['ML-DSA-44', 'P-256'],
        selection: { short: 'prefer' },
        alg: 'ES256',
      },
      {
        note: 'only short algorithms, with short: "require"',
        types: ['ML-DSA-44', 'P-256'],
        selection: { short: 'require' },
        alg: 'ES256',
      },
      {
        note: 'ML-DSA when it is the only option, with short: "prefer"',
        types: ['ML-DSA-44'],
        selection: { short: 'prefer' },
        alg: 'ML-DSA-44',
      },
      {
        note: 'ML-DSA last, for session keys',
        types: ['ML-DSA-44', 'P-256'],
        purpose: 'session',
        alg: 'ES256',
      },
      {
        note: '"prefer" over the purpose table',
        types: ['ML-DSA-44', 'P-256'],
        purpose: 'session',
        selection: { prefer: ['ML-DSA-44'] },
        alg: 'ML-DSA-44',
      },
      {
        note: '"prefer" over short: "prefer"',
        types: ['ML-DSA-44', 'P-256'],
        selection: { prefer: ['ML-DSA-44', 'ES256'], short: 'prefer' },
        alg: 'ML-DSA-44',
      },
      {
        note: 'short: "require" over "prefer"',
        types: ['ML-DSA-44', 'P-256'],
        selection: { prefer: ['ML-DSA-44', 'ES256'], short: 'require' },
        alg: 'ES256',
      },
      {
        note: 'ES256 ahead of ES256K',
        types: ['secp256k1', 'P-256'],
        alg: 'ES256',
      },
      {
        note: 'ES256 first among classical algorithms',
        types: ['secp256k1', 'Ed25519', 'P-384', 'P-256', 'RSA'],
        alg: 'ES256',
      },
      {
        note: 'EdDSA for an alg-less Ed25519 key',
        types: ['Ed25519'],
        alg: 'EdDSA',
      },
      {
        note: 'Ed25519 when listed with EdDSA',
        types: ['Ed25519'],
        header: { alg: ['EdDSA', 'Ed25519'] },
        alg: 'Ed25519',
      },
      {
        note: 'Ed25519 when it is the one "alg"',
        types: ['Ed25519'],
        header: { alg: 'Ed25519' },
        alg: 'Ed25519',
      },
      {
        note: 'PSS first for an alg-less RSA key',
        types: ['RSA'],
        alg: 'PS256',
      },
      {
        note: 'the only "alg" of the list the keys support',
        types: ['P-384', 'P-256'],
        header: { alg: ['RS256', 'ES384'] },
        alg: 'ES384',
      },
      {
        note: 'the purpose order among the listed algorithms',
        types: ['P-384', 'P-256'],
        header: { alg: ['ES384', 'ES256'] },
        alg: 'ES256',
      },
      {
        note: 'HMAC last',
        types: ['oct', 'RSA'],
        alg: 'PS256',
      },
      {
        note: 'HMAC for a secret-only keyset',
        types: ['oct'],
        alg: 'HS256',
      },
      {
        note: 'HMAC ahead of ML-DSA, with short: "prefer"',
        types: ['ML-DSA-44', 'oct'],
        selection: { short: 'prefer' },
        alg: 'HS256',
      },
    ]

    test.each(rows)(
      'signs with $alg: $note',
      async ({ types, purpose, header, selection, alg }) => {
        const keys = new Keyset(
          types.map((type) => key(type, {}, type)),
          { purpose },
        )
        const token = await keys.createJwt(header ?? {}, claims(), selection)
        const protectedHeader = decodeJwtHeaderUnverified(token)
        expect(protectedHeader.alg).toBe(alg)

        const signer = keys.get({ kid: protectedHeader.kid })
        expect(signer.algorithms).toContain(alg)
        await expect(keys.verifyJwt(token, VERIFY)).resolves.toHaveProperty(
          'key',
          signer,
        )

        const found = keys.findPrivateKey({
          usage: 'sign',
          alg: header?.alg,
          ...selection,
        })
        expect(found).toEqual({ key: signer, alg })
      },
    )

    test.each([
      {
        note: 'only ML-DSA keys, with short: "require"',
        types: ['ML-DSA-44'],
        selection: { short: 'require' },
      },
      {
        note: '"alg" ML-DSA-44, with short: "require"',
        types: ['ML-DSA-44', 'P-256'],
        header: { alg: 'ML-DSA-44' },
        selection: { short: 'require' },
      },
      {
        note: 'an "alg" no key supports',
        types: ['P-256'],
        header: { alg: ['RS256', 'ES384'] },
      },
      {
        note: 'a kid of a key not in the set',
        types: ['P-256'],
        header: { kid: 'other' },
      },
      {
        note: 'an "alg" the key of the kid does not support',
        types: ['P-384', 'P-256'],
        header: { kid: 'P-384', alg: 'ES256' },
      },
    ] as {
      note: string
      types: DummyKeyType[]
      header?: KeysetSignHeader
      selection?: JwsAlgorithmSelection
    }[])('cannot sign with $note', async ({ types, header, selection }) => {
      const keys = new Keyset(types.map((type) => key(type, {}, type)))
      await expect(
        keys.createJwt(header ?? {}, claims(), selection),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof JwtCreateError)
        expect(err.cause).toBeInstanceOf(JwkNotFoundError)
        return true
      })
    })
  })

  describe('createJwt', () => {
    it('signs with the key of the given kid', async () => {
      const keys = new Keyset([key('a'), key('b')])
      const token = await keys.createJwt({ kid: 'b' }, claims())
      expect(decodeJwtHeaderUnverified(token)).toEqual({
        alg: 'ES256',
        kid: 'b',
      })
    })

    test.each([
      { note: 'a revoked key', kid: 'revoked' },
      { note: 'an expired key', kid: 'expired' },
      { note: 'a key that is not valid yet', kid: 'future' },
      { note: 'any of them', kid: undefined },
    ])('never signs with $note', async ({ kid }) => {
      // Signing checks the keys against the current date
      const now = Math.floor(Date.now() / 1e3)
      const keys = new Keyset([
        key('revoked', { revoked: { revoked_at: now - 1 } }),
        key('expired', { exp: now - 1 }),
        key('future', { nbf: now + 60 }),
      ])
      await expect(keys.createJwt({ kid }, claims())).rejects.toBeInstanceOf(
        JwtCreateError,
      )
    })

    it('only takes the algorithm selection from its last argument', async () => {
      const keys = new Keyset([
        key('revoked', { revoked: { revoked_at: NOW_S - 1 } }),
        key('k384', {}, 'P-384'),
      ])
      const selection = {
        kid: 'revoked',
        alg: 'ES256',
        allowRevoked: true,
        usage: 'verify',
      }
      const token = await keys.createJwt({}, claims(), selection as never)
      expect(decodeJwtHeaderUnverified(token)).toEqual({
        alg: 'ES384',
        kid: 'k384',
      })
    })

    test.each([
      {
        note: 'a failing payload getter',
        payload: () => {
          throw new Error('getter failure')
        },
        cause: Error,
      },
      {
        note: 'a header the key rejects',
        header: { jwk: dummyJwk() },
        cause: JwkError,
      },
      {
        note: 'a failing primitive',
        signBytes: () => {
          throw new Error('platform failure')
        },
        cause: Error,
      },
    ])('wraps $note in a JwtCreateError', async (row) => {
      const signer = key('k')
      using _ = row.signBytes
        ? vi.spyOn(signer, 'signBytes').mockImplementation(row.signBytes)
        : undefined
      const keys = new Keyset([signer])
      await expect(
        keys.createJwt(row.header ?? {}, row.payload ?? claims()),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof JwtCreateError)
        expect(err.cause).toBeInstanceOf(row.cause)
        expect(err.cause).not.toBeInstanceOf(JwtCreateError)
        return true
      })
    })

    it('does not wrap a JwtCreateError', async () => {
      const keys = new Keyset([key('k')])
      await expect(keys.createJwt({}, { exp: -1 })).rejects.toSatisfy((err) => {
        assert(err instanceof JwtCreateError)
        expect(err.cause).not.toBeInstanceOf(JwtCreateError)
        return true
      })
    })
  })

  describe('verifyJwt', () => {
    it('verifies with an active key', async () => {
      const token = await keyset.createJwt({}, claims())
      const result = await keyset.verifyJwt(token, VERIFY)
      expect(result.key.kid).toBe('active')
      expect(result.key).toBeInstanceOf(DummyKey)
      expect(result.payload).toEqual(claims())
      expect(result.protectedHeader).toEqual({ alg: 'ES256', kid: 'active' })
      expect(result.acceptableUntil).toBe(NOW_S + 60)
    })

    it('does not verify with a revoked key, unless allowed', async () => {
      const signer = new Keyset([key('k')])
      const verifier = new Keyset([
        key('k', { revoked: { revoked_at: NOW_S } }),
      ])
      const token = await signer.createJwt({ alg: 'ES256' }, claims())

      await expect(verifier.verifyJwt(token, VERIFY)).rejects.toSatisfy(
        (err) => {
          assert(err instanceof JwsNoMatchingKeyError)
          expect(err.code).toBe('ERR_JWKS_NO_MATCHING_KEY')
          return true
        },
      )
      await expect(
        verifier.verifyJwt(token, { ...VERIFY, allowRevoked: true }),
      ).resolves.toHaveProperty('key.kid', 'k')
    })

    it('only counts `true` from a key whose verifyJws is overridden', async () => {
      const forger = new DummyKey(dummyJwk('P-256', { kid: 'k' }, 'forger'))
      const token = await forger.createJwt({ alg: 'ES256' }, claims())
      const verifier = new Keyset([
        new NonBooleanKey(dummyJwk('P-256', { kid: 'k' })),
      ])
      await expect(verifier.verifyJwt(token, VERIFY)).rejects.toBeInstanceOf(
        JwsSignatureError,
      )
    })

    it('applies clockTolerance in seconds to the keys', async () => {
      const signer = new Keyset([key('k')])
      const verifier = new Keyset([key('k', { exp: NOW_S - 10 })])
      const token = await signer.createJwt({ alg: 'ES256' }, claims())

      await expect(verifier.verifyJwt(token, VERIFY)).rejects.toBeInstanceOf(
        JwsNoMatchingKeyError,
      )
      await expect(
        verifier.verifyJwt(token, { ...VERIFY, clockTolerance: 30 }),
      ).resolves.toHaveProperty('key.kid', 'k')
    })

    it('throws a plain Error with clockTolerance: Infinity, before matching keys', async () => {
      const token = await new Keyset([key('k')]).createJwt({}, claims())
      for (const keys of [new Keyset([]), keyset]) {
        await expect(
          keys.verifyJwt(token, { ...VERIFY, clockTolerance: Infinity }),
        ).rejects.toSatisfy((err) => {
          expect(err).toBeInstanceOf(Error)
          expect(err).not.toBeInstanceOf(JoseError)
          return true
        })
      }
    })

    test.each([
      { note: 'expired', jwk: { exp: NOW_S - 60 } },
      { note: 'not yet valid', jwk: { nbf: NOW_S + 60 } },
    ])(
      'never verifies with an $note key, even under ignoreExpiration',
      async ({ jwk }) => {
        const token = await key('k').createJwt(
          { alg: 'ES256' },
          { exp: NOW_S - 120 },
        )
        const options = { ...VERIFY, ignoreExpiration: true }
        await expect(
          new Keyset([key('k')]).verifyJwt(token, options),
        ).resolves.toBeDefined()
        await expect(
          new Keyset([key('k', jwk)]).verifyJwt(token, options),
        ).rejects.toBeInstanceOf(JwsNoMatchingKeyError)
      },
    )

    it('never verifies with a key that is not a JwsKey', async () => {
      const jwk = dummyJwk('P-256', {}, 'native')
      const token = await new NativeKey(jwk).createJwt(
        { alg: 'ES256' },
        claims(),
      )
      await expect(
        new Keyset([new NativeKey(jwk)]).verifyJwt(token, VERIFY),
      ).rejects.toBeInstanceOf(JwsNoMatchingKeyError)

      const verifier = new DummyKey(jwk)
      const result = await new Keyset([new NativeKey(jwk), verifier]).verifyJwt(
        token,
        VERIFY,
      )
      expect(result.key).toBe(verifier)
    })

    it('tries at most maxCandidates keys for a token without kid', async () => {
      const keys = anonymousKeys(6)
      const token = await keys[5].createJwt({ alg: 'ES256' }, claims())

      using verifyBytes = vi.spyOn(DummyKey.prototype, 'verifyBytes')
      await expect(
        new Keyset(keys).verifyJwt(token, VERIFY),
      ).rejects.toBeInstanceOf(JwsSignatureError)
      expect(verifyBytes).toHaveBeenCalledTimes(4)

      verifyBytes.mockClear()
      const result = await new Keyset(keys, { maxCandidates: 6 }).verifyJwt(
        token,
        VERIFY,
      )
      expect(result.key).toBe(keys[5])
      expect(verifyBytes).toHaveBeenCalledTimes(6)
    })

    it('only counts active keys of the token\'s "alg" as candidates', async () => {
      const [signer, ...others] = anonymousKeys(5)
      const token = await signer.createJwt({ alg: 'ES256' }, claims())
      const keys = new Keyset([
        ...others.map(
          (other) => new DummyKey({ ...other.jwk, exp: NOW_S - 1 }),
        ),
        ...[1, 2, 3, 4].map(
          (i) => new DummyKey(dummyJwk('P-384', {}, `p384-${i}`)),
        ),
        signer,
      ])
      await expect(keys.verifyJwt(token, VERIFY)).resolves.toHaveProperty(
        'key',
        signer,
      )
    })

    it("only tries the key of the token's kid", async () => {
      const keys = new Keyset([
        ...anonymousKeys(5),
        key('a'),
        key('b', {}, 'P-384'),
        key('c'),
      ])
      const token = await keys.createJwt({ kid: 'c' }, claims())

      using verifyBytes = vi.spyOn(DummyKey.prototype, 'verifyBytes')
      await expect(keys.verifyJwt(token, VERIFY)).resolves.toHaveProperty(
        'key.kid',
        'c',
      )
      expect(verifyBytes).toHaveBeenCalledOnce()
    })

    it('verifies the signature with each candidate, and the claims once', async () => {
      const keys = anonymousKeys(3)
      const token = await keys[2].createJwt(
        { alg: 'ES256' },
        { ...claims(), aud: 'https://aud' },
      )

      using verifyJws = vi.spyOn(DummyKey.prototype, 'verifyJws')
      const audience = vi.fn((aud: string) => aud === 'https://aud')
      const result = await new Keyset(keys).verifyJwt(token, {
        ...VERIFY,
        audience,
      })
      expect(result.key).toBe(keys[2])
      expect(verifyJws).toHaveBeenCalledTimes(3)
      expect(audience).toHaveBeenCalledOnce()
    })

    it('reports an expired token signed by a later candidate as expired', async () => {
      const keys = anonymousKeys(3)
      const token = await keys[1].createJwt(
        { alg: 'ES256' },
        { exp: NOW_S - 1 },
      )
      await expect(
        new Keyset(keys).verifyJwt(token, VERIFY),
      ).rejects.toBeInstanceOf(JwtExpiredError)

      const signature = signatureOf(token)
      signature[0] ^= 1
      await expect(
        new Keyset(keys).verifyJwt(withSignature(token, signature), VERIFY),
      ).rejects.toBeInstanceOf(JwsSignatureError)
    })

    test.each([
      {
        note: 'throws',
        impl: () => {
          throw new Error('platform failure')
        },
      },
      { note: 'rejects', impl: () => Promise.reject(new Error('failure')) },
    ])(
      'lets the JwkError of a key whose primitive $note through',
      async ({ impl }) => {
        const [first, signer] = anonymousKeys(2)
        const token = await signer.createJwt({ alg: 'ES256' }, claims())
        using _ = vi.spyOn(first, 'verifyBytes').mockImplementation(impl)
        await expect(
          new Keyset([first, signer]).verifyJwt(token, VERIFY),
        ).rejects.toSatisfy((err) => {
          assert(err instanceof JwkError)
          expect(err).not.toBeInstanceOf(JwtVerifyError)
          return true
        })
      },
    )

    it('rejects a token of an algorithm no key supports', async () => {
      const token = await key('k', {}, 'oct').createJwt(
        { alg: 'HS256' },
        claims(),
      )
      await expect(keyset.verifyJwt(token, VERIFY)).rejects.toBeInstanceOf(
        JwsNoMatchingKeyError,
      )
    })

    it('applies the header policy before matching keys', async () => {
      const signer = key('k')
      const keys = new Keyset([signer])
      using verifyBytes = vi.spyOn(DummyKey.prototype, 'verifyBytes')

      const token = await keys.createJwt({}, claims())
      await expect(
        keys.verifyJwt(token, { ...VERIFY, algorithms: ['ES384'] }),
      ).rejects.toBeInstanceOf(JwsAlgorithmNotAllowedError)

      const anonymous = await new DummyKey(
        dummyJwk('P-256', {}, 'P-256:k'),
      ).createJwt({ alg: 'ES256' }, claims())
      await expect(
        keys.verifyJwt(anonymous, { ...VERIFY, requireKid: true }),
      ).rejects.toBeInstanceOf(JwsInvalidError)

      const embedded = await keys.createJwt({ jwk: signer.bareJwk }, claims())
      await expect(keys.verifyJwt(embedded, VERIFY)).rejects.toBeInstanceOf(
        JwsInvalidError,
      )

      expect(verifyBytes).not.toHaveBeenCalled()
    })
  })

  describe('published JWKs', () => {
    it('are cached', () => {
      expect(keyset.publicJwks).toBe(keyset.publicJwks)
      expect(keyset.privateJwks).toBe(keyset.privateJwks)
    })

    it('include the public keys with a kid', () => {
      const keys = new Keyset([
        key('a'),
        new DummyKey(dummyJwk('P-256', {}, 'anonymous')),
        key('public', { d: undefined }),
        key('secret', {}, 'oct'),
        key('ml-dsa', {}, 'ML-DSA-44'),
      ])
      expect(keys.publicJwks.keys.map((jwk) => jwk.kid)).toEqual([
        'a',
        'public',
        'ml-dsa',
      ])
      for (const jwk of keys.publicJwks.keys) {
        for (const name of ['d', 'k', 'priv']) {
          expect(jwk).not.toHaveProperty(name)
        }
      }
      expect(Object.isFrozen(keys.publicJwks)).toBe(true)
      expect(Object.isFrozen(keys.publicJwks.keys)).toBe(true)
    })

    it('include the private keys, secret ones too', () => {
      const keys = new Keyset([
        key('a'),
        key('public', { d: undefined }),
        key('secret', {}, 'oct'),
      ])
      expect(keys.privateJwks.keys.map((jwk) => jwk.kid)).toEqual([
        'a',
        'secret',
      ])
      expect(Object.isFrozen(keys.privateJwks.keys)).toBe(true)
    })

    it('serialize through a copy', () => {
      const jwks = keyset.toJSON()
      expect(jwks).toEqual(keyset.publicJwks)
      jwks.keys.pop()
      expect(keyset.publicJwks.keys).toHaveLength(4)
    })
  })
})
