import { assert, describe, expect, it, test, vi } from 'vitest'
import {
  JWS_ALGORITHMS,
  JoseError,
  JoseInternalError,
  type Jwk,
  JwkError,
  type JwkPlatform,
  JwkUnsupportedError,
  type Jwks,
  type JwksVerifyOptions,
  JwsAlgorithmNotAllowedError,
  JwsInvalidError,
  JwsNoMatchingKeyError,
  JwsSignatureError,
  JwsUnsupportedError,
  JwtClaimError,
  JwtExpiredError,
  JwtVerifyError,
  isSymmetricJwsAlgorithm,
  verifyJwtWithJwks,
} from '@atproto/jwk'
import {
  DUMMY_KEY_TYPES,
  DummyKey,
  type DummyKeyType,
  NonBooleanKey,
  dummyJwk,
  dummyPlatform,
  signJwt,
  signatureOf,
  withSignature,
} from './_dummy-key.js'

// Client assertions and attestations (RFC 7523): the token names a key of a
// JWK Set the peer controls, e.g. from client metadata (up to 512 kB).

const NOW_S = Math.floor(Date.now() / 1e3)
const AUDIENCE = 'https://server.example'
const CLAIMS = Object.freeze({
  iss: 'client',
  sub: 'client',
  aud: AUDIENCE,
  jti: 'jti',
  iat: NOW_S,
  exp: NOW_S + 60,
})

const ASYMMETRIC_ALGORITHMS = JWS_ALGORITHMS.filter(
  (alg) => !isSymmetricJwsAlgorithm(alg),
)

const b64u = (length: number, fill = 1) =>
  Buffer.alloc(length, fill).toString('base64url')

const clientKey = (kid?: string, type: DummyKeyType = 'P-256', seed = kid) =>
  new DummyKey(dummyJwk(type, { kid }, `client:${type}:${seed ?? ''}`))

/** The JWK Set entry of a key */
const entry = (key: DummyKey, extra: Record<string, unknown> = {}) => ({
  ...key.publicJwk,
  ...extra,
})

function options(
  overrides: Partial<JwksVerifyOptions<never>> = {},
): JwksVerifyOptions<never> {
  return {
    typ: null,
    audience: { sole: AUDIENCE },
    algorithms: ASYMMETRIC_ALGORITHMS,
    platform: dummyPlatform(),
    ...overrides,
  }
}

/** Options whose platform records its imports */
function spiedOptions(overrides: Partial<JwksVerifyOptions<never>> = {}) {
  const platform = dummyPlatform()
  const importPublicJwk = vi.fn(platform.importPublicJwk)
  return {
    importPublicJwk,
    options: options({
      platform: { ...platform, importPublicJwk },
      ...overrides,
    }),
  }
}

const assertion = (key: DummyKey, header: Record<string, unknown> = {}) =>
  signJwt(
    key,
    { alg: key.algorithms[0], ...(key.kid && { kid: key.kid }), ...header },
    CLAIMS,
  )

describe(verifyJwtWithJwks, () => {
  test.each(ASYMMETRIC_ALGORITHMS)(
    'verifies a %s token with the JWK Set entry of its kid',
    async (alg) => {
      const signer = clientKey('signer', DUMMY_KEY_TYPES[alg])
      const jwks = {
        keys: [
          entry(clientKey('a', DUMMY_KEY_TYPES[alg])),
          entry(signer),
          entry(clientKey('b', DUMMY_KEY_TYPES[alg])),
        ],
      }
      const token = await assertion(signer, { alg })
      const { importPublicJwk, options } = spiedOptions()

      const result = await verifyJwtWithJwks(token, jwks as Jwks, options)
      expect(result.key).toBeInstanceOf(DummyKey)
      expect(result.key.algorithms).toContain(alg)
      expect(result.jwk).toEqual(signer.publicJwk)
      expect(result.protectedHeader).toEqual({ alg, kid: 'signer' })
      expect(result.payload).toEqual(CLAIMS)
      expect(result.acceptableUntil).toBe(NOW_S + 60)
      expect(importPublicJwk).toHaveBeenCalledExactlyOnceWith(result.jwk, {
        alg,
      })
    },
  )

  it('tries the entries in JWK Set order for a token without kid', async () => {
    const keys = [0, 1, 2].map((i) => clientKey(undefined, 'P-256', `${i}`))
    const token = await assertion(keys[2])
    const { importPublicJwk, options } = spiedOptions()

    const result = await verifyJwtWithJwks(
      token,
      { keys: keys.map((key, i) => entry(key, { kid: `k${i}` })) } as Jwks,
      options,
    )
    expect(result.jwk.kid).toBe('k2')
    expect(importPublicJwk).toHaveBeenCalledTimes(3)
  })

  test.each([
    { note: 'an alg-less Ed25519 key, under "Ed25519"', alg: 'Ed25519' },
    { note: 'an alg-less Ed25519 key, under "EdDSA"', alg: 'EdDSA' },
    {
      note: 'a key bound to the token\'s "alg"',
      alg: 'EdDSA',
      extra: { alg: 'EdDSA' },
    },
  ])('verifies with $note', async ({ alg, extra }) => {
    const signer = clientKey('k', 'Ed25519')
    const token = await assertion(signer, { alg })
    await expect(
      verifyJwtWithJwks(
        token,
        { keys: [entry(signer, extra)] } as Jwks,
        options(),
      ),
    ).resolves.toHaveProperty('protectedHeader.alg', alg)
  })

  it('only counts `true` from an imported key whose verifyJws is overridden', async () => {
    const platform: JwkPlatform = {
      ...dummyPlatform(),
      importPublicJwk: (jwk, opts) =>
        new NonBooleanKey({ ...(jwk as object), ...opts } as Jwk),
    }
    const forger = clientKey('k', 'P-256', 'forger')
    const jwks = { keys: [entry(clientKey('k'))] }
    await expect(
      verifyJwtWithJwks(
        await assertion(forger),
        jwks as Jwks,
        options({ platform }),
      ),
    ).rejects.toBeInstanceOf(JwsSignatureError)
  })

  it('verifies with a duplicate kid', async () => {
    const signer = clientKey('k')
    const impostor = clientKey('k', 'P-256', 'impostor')
    const token = await assertion(signer)
    const { importPublicJwk, options } = spiedOptions()

    const result = await verifyJwtWithJwks(
      token,
      { keys: [entry(impostor), entry(signer)] } as Jwks,
      options,
    )
    expect(result.jwk).toEqual(signer.publicJwk)
    expect(importPublicJwk).toHaveBeenCalledTimes(2)
  })

  test.each([
    { note: 'a kid of no entry', keys: [entry(clientKey('other'))] },
    { note: 'an empty JWK Set', keys: [] },
    {
      note: 'entries of another curve',
      keys: [entry(clientKey('signer', 'P-384'))],
    },
    {
      note: 'entries of another key type',
      keys: [entry(clientKey('signer', 'RSA'))],
    },
    {
      note: 'an entry bound to another "alg"',
      keys: [{ ...entry(clientKey('signer')), alg: 'ES384' }],
    },
    {
      note: 'an entry for encryption',
      keys: [entry(clientKey('signer'), { use: 'enc' })],
    },
    {
      note: 'an entry whose "key_ops" do not verify',
      keys: [entry(clientKey('signer'), { key_ops: ['encrypt'] })],
    },
    { note: 'entries that are not objects', keys: [null, 'signer', 1, []] },
  ])('finds no key with $note', async ({ keys }) => {
    const token = await assertion(clientKey('signer'))
    const { importPublicJwk, options } = spiedOptions()
    await expect(
      verifyJwtWithJwks(token, { keys } as Jwks, options),
    ).rejects.toSatisfy((err) => {
      assert(err instanceof JwsNoMatchingKeyError)
      expect(err.code).toBe('ERR_JWKS_NO_MATCHING_KEY')
      return true
    })
    expect(importPublicJwk).not.toHaveBeenCalled()
  })

  test.each([
    { note: 'null', jwks: null },
    { note: 'a string', jwks: 'jwks' },
    { note: 'without "keys"', jwks: {} },
    { note: 'whose "keys" is not an array', jwks: { keys: { 0: {} } } },
  ])('finds no key in a JWK Set that is $note', async ({ jwks }) => {
    const token = await assertion(clientKey('signer'))
    await expect(
      verifyJwtWithJwks(token, jwks as never, options()),
    ).rejects.toBeInstanceOf(JwsNoMatchingKeyError)
  })

  test.each([
    {
      note: 'binding the alg-less Ed25519 key to "EdDSA"',
      alg: 'Ed25519',
      extra: { alg: 'EdDSA' },
    },
    {
      note: 'binding the alg-less Ed25519 key to "Ed25519"',
      alg: 'EdDSA',
      extra: { alg: 'Ed25519' },
    },
    {
      note: 'binding the RSA key to RS256',
      alg: 'PS256',
      extra: { alg: 'RS256' },
      type: 'RSA',
    },
  ] as {
    note: string
    alg: string
    extra: Record<string, unknown>
    type?: DummyKeyType
  }[])('finds no key with an entry $note', async ({ alg, extra, type }) => {
    const signer = clientKey('k', type ?? 'Ed25519')
    await expect(
      verifyJwtWithJwks(
        await assertion(signer, { alg }),
        { keys: [entry(signer, extra)] } as Jwks,
        options(),
      ),
    ).rejects.toBeInstanceOf(JwsNoMatchingKeyError)
  })

  describe('candidate keys', () => {
    const signer = clientKey('signer')
    const { d } = dummyJwk('P-256', {}, 'client:P-256:signer') as { d: string }

    test.each([
      { note: 'its private key ("d")', extra: { d } },
      { note: 'a "k"', extra: { k: b64u(32) } },
      { note: 'a "p"', extra: { p: b64u(128) } },
      { note: 'a "priv"', extra: { priv: b64u(32) } },
      { note: 'an "oth"', extra: { oth: [] } },
      { note: 'a null "d"', extra: { d: null } },
      {
        note: 'a padded "x"',
        extra: { x: `${(signer.bareJwk as { x: string }).x}=` },
      },
      { note: 'an "x" too short', extra: { x: b64u(31) } },
      { note: 'a private "key_ops"', extra: { key_ops: ['sign', 'verify'] } },
    ])('are rejected with $note, without being imported', async ({ extra }) => {
      const token = await assertion(signer)
      const { importPublicJwk, options } = spiedOptions()
      await expect(
        verifyJwtWithJwks(
          token,
          { keys: [entry(signer, extra)] } as Jwks,
          options,
        ),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof JwsInvalidError)
        expect(err.code).toBe('ERR_JWS_INVALID')
        expect(err.cause).toBeInstanceOf(JwkError)
        return true
      })
      expect(importPublicJwk).not.toHaveBeenCalled()
    })

    test.each([
      {
        note: 'a 1024 bit modulus',
        extra: { n: Buffer.alloc(128, 0xff).toString('base64url') },
      },
      { note: 'an exponent of 3', extra: { e: 'Aw' } },
    ])('are rejected for an RSA key with $note', async ({ extra }) => {
      const rsa = clientKey('rsa', 'RSA')
      await expect(
        verifyJwtWithJwks(
          await assertion(rsa, { alg: 'RS256' }),
          { keys: [entry(rsa, extra)] } as Jwks,
          options(),
        ),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof JwsInvalidError)
        expect(err.cause).toBeInstanceOf(JwkError)
        return true
      })
    })

    it('are skipped when invalid, for a later one', async () => {
      const token = await assertion(signer)
      const { importPublicJwk, options } = spiedOptions()
      const result = await verifyJwtWithJwks(
        token,
        {
          keys: [
            entry(signer, { x: b64u(31) }),
            entry(signer, { d }),
            entry(signer),
          ],
        } as Jwks,
        options,
      )
      expect(result.jwk).toEqual(signer.publicJwk)
      expect(importPublicJwk).toHaveBeenCalledOnce()
    })

    it('are imported at most maxCandidates times, whatever the JWK Set size', async () => {
      const other = clientKey(undefined, 'P-256', 'other')
      const anonymous = clientKey(undefined, 'P-256', 'signer')
      const token = await assertion(anonymous)
      const keys = Array.from({ length: 3433 }, () => entry(other))
      keys.push(entry(anonymous))

      const spied = spiedOptions()
      await expect(
        verifyJwtWithJwks(token, { keys } as Jwks, spied.options),
      ).rejects.toBeInstanceOf(JwsSignatureError)
      expect(spied.importPublicJwk).toHaveBeenCalledTimes(4)

      const two = spiedOptions({ maxCandidates: 2 })
      await expect(
        verifyJwtWithJwks(token, { keys } as Jwks, two.options),
      ).rejects.toBeInstanceOf(JwsSignatureError)
      expect(two.importPublicJwk).toHaveBeenCalledTimes(2)
    })

    it('are validated at most maxCandidates times, whatever the JWK Set size', async () => {
      const token = await assertion(clientKey(undefined, 'P-256', 'signer'))
      const invalid = entry(clientKey(undefined, 'P-256', 'other'), {
        x: b64u(31),
      })
      const keys = Array.from({ length: 3433 }, () => invalid)

      const { importPublicJwk, options } = spiedOptions()
      await expect(
        verifyJwtWithJwks(token, { keys } as Jwks, options),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof JwsInvalidError)
        assert(err.cause instanceof AggregateError)
        expect(err.cause.errors).toHaveLength(4)
        for (const cause of err.cause.errors) {
          expect(cause).toBeInstanceOf(JwkError)
        }
        return true
      })
      expect(importPublicJwk).not.toHaveBeenCalled()
    })

    it('count toward maxCandidates whether or not they are valid', async () => {
      const anonymous = clientKey(undefined, 'P-256', 'signer')
      const token = await assertion(anonymous)
      const keys = [
        entry(anonymous, { x: b64u(31) }),
        entry(anonymous, { x: b64u(31) }),
        entry(anonymous, { x: b64u(31) }),
        entry(anonymous),
      ]
      await expect(
        verifyJwtWithJwks(token, { keys } as Jwks, options()),
      ).resolves.toBeDefined()
      await expect(
        verifyJwtWithJwks(
          token,
          { keys } as Jwks,
          options({ maxCandidates: 3 }),
        ),
      ).rejects.toBeInstanceOf(JwsInvalidError)
    })
  })

  // A JwkError while using the peer's key is the token's fault, as far as the
  // verifier can tell: it becomes a JwtVerifyError, keeping its cause.
  describe('peer key failures', () => {
    const signer = clientKey('signer')
    const jwks = { keys: [entry(signer)] } as Jwks
    const platformWith = (importPublicJwk: () => never) =>
      options({ platform: { ...dummyPlatform(), importPublicJwk } })

    test.each([
      {
        note: 'throws a JwkError',
        cause: new JwkError('bad key'),
        error: JwsInvalidError,
        code: 'ERR_JWS_INVALID',
      },
      {
        note: 'throws a JwkUnsupportedError',
        cause: new JwkUnsupportedError(),
        error: JwsUnsupportedError,
        code: 'ERR_JOSE_NOT_SUPPORTED',
      },
      {
        note: 'throws a raw error',
        cause: new TypeError('platform failure'),
        error: JwsInvalidError,
        code: 'ERR_JWS_INVALID',
      },
      {
        note: 'rejects with a JwkError',
        cause: new JwkError('bad key'),
        async: true,
        error: JwsInvalidError,
        code: 'ERR_JWS_INVALID',
      },
    ])('import $note: a $error.name', async ({ cause, async, error, code }) => {
      const token = await assertion(signer)
      await expect(
        verifyJwtWithJwks(
          token,
          jwks,
          platformWith(() => {
            if (async) return Promise.reject(cause) as never
            throw cause
          }),
        ),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof error)
        assert(err instanceof JwtVerifyError)
        expect(err).not.toBeInstanceOf(JoseInternalError)
        expect(err.code).toBe(code)
        expect(err.cause).toBe(cause)
        return true
      })
    })

    it('import fails for every candidate: an aggregate cause', async () => {
      const token = await assertion(signer)
      const causes = [new JwkError('first'), new JwkError('second')]
      let i = 0
      await expect(
        verifyJwtWithJwks(
          token,
          { keys: [entry(signer), entry(signer)] } as Jwks,
          platformWith(() => {
            throw causes[i++]
          }),
        ),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof JwsInvalidError)
        assert(err.cause instanceof AggregateError)
        expect(err.cause.errors).toHaveLength(2)
        expect(err.cause.errors[0]).toBe(causes[0])
        expect(err.cause.errors[1]).toBe(causes[1])
        return true
      })
    })

    it('verify throws a raw error: a JwsInvalidError', async () => {
      const token = await assertion(signer)
      const cause = new Error('platform failure')
      using _ = vi
        .spyOn(DummyKey.prototype, 'verifyBytes')
        .mockImplementation(() => {
          throw cause
        })
      await expect(verifyJwtWithJwks(token, jwks, options())).rejects.toSatisfy(
        (err) => {
          assert(err instanceof JwsInvalidError)
          assert(err.cause instanceof JwkError)
          expect(err.cause.cause).toBe(cause)
          return true
        },
      )
    })

    it('verify returns false: a JwsSignatureError', async () => {
      const token = await assertion(signer)
      const signature = signatureOf(token)
      signature[0] ^= 1
      await expect(
        verifyJwtWithJwks(withSignature(token, signature), jwks, options()),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof JwsSignatureError)
        expect(err.code).toBe('ERR_JWS_SIGNATURE_VERIFICATION_FAILED')
        return true
      })
    })
  })

  describe('header policy', () => {
    const signer = clientKey('signer')
    const jwks = { keys: [entry(signer)] } as Jwks

    test.each([
      {
        note: 'an "alg" not in "algorithms"',
        header: {},
        overrides: { algorithms: ['ES384'] },
        error: JwsAlgorithmNotAllowedError,
      },
      {
        note: 'HS256, with the bytes of the public key as secret',
        header: { alg: 'HS256' },
        error: JwsAlgorithmNotAllowedError,
      },
      {
        note: '"none"',
        header: { alg: 'none' },
        error: JwsAlgorithmNotAllowedError,
      },
      {
        note: 'no kid, with requireKid',
        header: { kid: undefined },
        overrides: { requireKid: true },
        error: JwsInvalidError,
      },
      {
        note: 'an embedded "jwk"',
        header: { jwk: signer.bareJwk },
        error: JwsInvalidError,
      },
      {
        note: 'a "jku"',
        header: { jku: 'https://jwks.example' },
        error: JwsInvalidError,
      },
      {
        note: 'an unknown "crit" extension',
        header: { crit: ['ext'], ext: true },
        error: JwsUnsupportedError,
      },
    ] as {
      note: string
      header: Record<string, unknown>
      overrides?: Partial<JwksVerifyOptions<never>>
      error: typeof JwtVerifyError
    }[])(
      'rejects $note before selecting keys',
      async ({ header, overrides, error }) => {
        const token = await assertion(signer, header)
        const { importPublicJwk, options } = spiedOptions(overrides)
        await expect(
          verifyJwtWithJwks(token, jwks, options),
        ).rejects.toBeInstanceOf(error)
        expect(importPublicJwk).not.toHaveBeenCalled()
      },
    )
  })

  describe('claims', () => {
    const signer = clientKey('signer')
    const jwks = { keys: [entry(signer)] } as Jwks

    it('are checked after the signature', async () => {
      const token = await signJwt(
        signer,
        { alg: 'ES256', kid: 'signer' },
        { ...CLAIMS, exp: NOW_S - 60 },
      )
      await expect(
        verifyJwtWithJwks(token, jwks, options()),
      ).rejects.toBeInstanceOf(JwtExpiredError)

      const signature = signatureOf(token)
      signature[0] ^= 1
      await expect(
        verifyJwtWithJwks(withSignature(token, signature), jwks, options()),
      ).rejects.toBeInstanceOf(JwsSignatureError)
    })

    it('check the audience', async () => {
      const token = await assertion(signer)
      await expect(
        verifyJwtWithJwks(token, jwks, options({ audience: 'https://other' })),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof JwtClaimError)
        expect(err.claim).toBe('aud')
        return true
      })
    })
  })

  test.each([
    { note: 'without "algorithms"', overrides: { algorithms: undefined } },
    { note: 'with empty "algorithms"', overrides: { algorithms: [] } },
    { note: 'with HS256', overrides: { algorithms: ['ES256', 'HS256'] } },
    { note: 'without "platform"', overrides: { platform: undefined } },
    {
      note: 'with a platform without importPublicJwk',
      overrides: {
        platform: { ...dummyPlatform(), importPublicJwk: undefined },
      },
    },
    { note: 'with maxCandidates: 0', overrides: { maxCandidates: 0 } },
    { note: 'with maxCandidates: 1.5', overrides: { maxCandidates: 1.5 } },
    { note: 'without "typ"', overrides: { typ: undefined } },
    { note: 'without "audience"', overrides: { audience: undefined } },
    {
      note: 'with clockTolerance: Infinity',
      overrides: { clockTolerance: Infinity },
    },
  ])('throws a plain Error $note', async ({ overrides }) => {
    const signer = clientKey('signer')
    const token = await assertion(signer)
    await expect(
      verifyJwtWithJwks(
        token,
        { keys: [entry(signer)] } as Jwks,
        {
          ...options(),
          ...overrides,
        } as never,
      ),
    ).rejects.toSatisfy((err) => {
      expect(err).toBeInstanceOf(Error)
      expect(err).not.toBeInstanceOf(JoseError)
      expect(err).not.toBeInstanceOf(TypeError)
      return true
    })
  })
})
