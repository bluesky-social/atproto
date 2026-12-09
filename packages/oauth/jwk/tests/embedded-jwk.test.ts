import { assert, describe, expect, it, test, vi } from 'vitest'
import {
  type EmbeddedJwkVerifyOptions,
  JWS_ALGORITHMS,
  JoseError,
  JoseInternalError,
  type Jwk,
  JwkError,
  type JwkPlatform,
  JwkUnsupportedError,
  JwsAlgorithmNotAllowedError,
  JwsInvalidError,
  JwsSignatureError,
  JwsUnsupportedError,
  JwtClaimError,
  JwtExpiredError,
  JwtVerifyError,
  ValidationError,
  isSymmetricJwsAlgorithm,
  verifyJwtWithEmbeddedJwk,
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

// DPoP proofs (RFC 9449 §4): the token carries the public key that signed it.

const NOW_S = Math.floor(Date.now() / 1e3)
const CLAIMS = Object.freeze({
  jti: 'jti',
  htm: 'POST',
  htu: 'https://server.example/token',
  iat: NOW_S,
})

const ASYMMETRIC_ALGORITHMS = JWS_ALGORITHMS.filter(
  (alg) => !isSymmetricJwsAlgorithm(alg),
)

const b64u = (length: number, fill = 1) =>
  Buffer.alloc(length, fill).toString('base64url')

const signer = (type: DummyKeyType = 'P-256', extra = {}) =>
  new DummyKey(dummyJwk(type, extra, `dpop:${type}`))

function options(
  overrides: Partial<EmbeddedJwkVerifyOptions<never>> = {},
): EmbeddedJwkVerifyOptions<never> {
  return {
    typ: 'dpop+jwt',
    algorithms: ASYMMETRIC_ALGORITHMS,
    maxTokenAge: 60,
    platform: dummyPlatform(),
    ...overrides,
  }
}

/** A proof signed by `key`, embedding `jwk` (by default, its bare JWK). */
function proof(
  key: DummyKey,
  header: Record<string, unknown> = {},
  claims: Record<string, unknown> = CLAIMS,
) {
  return signJwt(
    key,
    { alg: key.algorithms[0], typ: 'dpop+jwt', jwk: key.bareJwk, ...header },
    claims,
  )
}

describe(verifyJwtWithEmbeddedJwk, () => {
  test.each(ASYMMETRIC_ALGORITHMS)(
    'verifies a %s token with the key in its "jwk" header',
    async (alg) => {
      const key = signer(DUMMY_KEY_TYPES[alg])
      const token = await proof(key, { alg })
      const platform = dummyPlatform()
      using importPublicJwk = vi.spyOn(platform, 'importPublicJwk')

      const result = await verifyJwtWithEmbeddedJwk(
        token,
        options({ platform }),
      )
      expect(result.protectedHeader).toEqual({
        alg,
        typ: 'dpop+jwt',
        jwk: key.bareJwk,
      })
      expect(result.payload).toEqual(CLAIMS)
      expect(result.jwk).toEqual(key.bareJwk)
      expect(result.jkt).toBe(await key.deriveJwkThumbprint())
      expect(result.acceptableUntil).toBe(NOW_S + 61)
      expect(importPublicJwk).toHaveBeenCalledExactlyOnceWith(result.jwk, {
        alg,
      })
    },
  )

  it('returns the validated "jwk", without unknown members', async () => {
    const key = signer()
    const jwk = {
      ...key.bareJwk,
      kid: 'kid',
      use: 'sig',
      key_ops: ['verify'],
      ext: true,
      foo: 'bar',
    }
    const result = await verifyJwtWithEmbeddedJwk(
      await proof(key, { jwk }),
      options(),
    )
    const { foo: _, ...expected } = jwk
    expect(result.jwk).toEqual(expected)
    expect(result.jkt).toBe(await key.deriveJwkThumbprint())
  })

  test.each(['Ed25519', 'EdDSA'] as const)(
    'verifies an alg-less Ed25519 key under "%s", with the same thumbprint',
    async (alg) => {
      const key = signer('Ed25519')
      const result = await verifyJwtWithEmbeddedJwk(
        await proof(key, { alg }),
        options(),
      )
      expect(result.protectedHeader.alg).toBe(alg)
      expect(result.jkt).toBe(await key.deriveJwkThumbprint())
    },
  )

  it('verifies a key bound to the token\'s "alg"', async () => {
    const key = signer('Ed25519')
    for (const alg of ['Ed25519', 'EdDSA']) {
      const jwk = { ...key.bareJwk, alg }
      await expect(
        verifyJwtWithEmbeddedJwk(await proof(key, { alg, jwk }), options()),
      ).resolves.toHaveProperty('jwk.alg', alg)
    }
  })

  it('does not check "aud" unless asked to', async () => {
    const token = await proof(signer(), {}, { ...CLAIMS, aud: 'https://aud' })
    await expect(
      verifyJwtWithEmbeddedJwk(token, options()),
    ).resolves.toBeDefined()
    await expect(
      verifyJwtWithEmbeddedJwk(token, options({ audience: 'https://other' })),
    ).rejects.toSatisfy((err) => {
      assert(err instanceof JwtClaimError)
      expect(err.claim).toBe('aud')
      return true
    })
  })

  it('never requires a "kid"', async () => {
    const token = await proof(signer())
    await expect(
      verifyJwtWithEmbeddedJwk(token, {
        ...options(),
        requireKid: true,
      } as never),
    ).resolves.toBeDefined()
  })

  test.each([
    { note: '"DPoP+JWT"', typ: 'DPoP+JWT' },
    { note: '"application/dpop+jwt"', typ: 'application/dpop+jwt' },
  ])('normalizes a "typ" of $note', async ({ typ }) => {
    const token = await proof(signer(), { typ })
    await expect(
      verifyJwtWithEmbeddedJwk(token, options()),
    ).resolves.toBeDefined()
  })

  it('rejects another "typ"', async () => {
    const token = await proof(signer(), { typ: 'jwt' })
    await expect(verifyJwtWithEmbeddedJwk(token, options())).rejects.toSatisfy(
      (err) => {
        assert(err instanceof JwtClaimError)
        expect(err.claim).toBe('typ')
        return true
      },
    )
  })

  test.each([
    { note: 'without "algorithms"', overrides: { algorithms: undefined } },
    { note: 'with empty "algorithms"', overrides: { algorithms: [] } },
    { note: 'with HS256', overrides: { algorithms: ['ES256', 'HS256'] } },
    { note: 'with HS512', overrides: { algorithms: ['HS512'] } },
    { note: 'without "platform"', overrides: { platform: undefined } },
    {
      note: 'with a platform without digest',
      overrides: { platform: { ...dummyPlatform(), digest: undefined } },
    },
    {
      note: 'with a platform without importPublicJwk',
      overrides: {
        platform: { ...dummyPlatform(), importPublicJwk: undefined },
      },
    },
    { note: 'without "typ"', overrides: { typ: undefined } },
    {
      note: 'with clockTolerance: Infinity',
      overrides: { clockTolerance: Infinity },
    },
  ])('throws a plain Error $note', async ({ overrides }) => {
    const token = await proof(signer())
    await expect(
      verifyJwtWithEmbeddedJwk(token, { ...options(), ...overrides } as never),
    ).rejects.toSatisfy((err) => {
      expect(err).toBeInstanceOf(Error)
      expect(err).not.toBeInstanceOf(JoseError)
      expect(err).not.toBeInstanceOf(TypeError)
      return true
    })
  })

  test.each([
    { note: 'without "jwk"', jwk: undefined },
    { note: 'with a string "jwk"', jwk: 'jwk' },
    { note: 'with an array "jwk"', jwk: [] },
    { note: 'with a null "jwk"', jwk: null },
  ])('rejects a token $note', async ({ jwk }) => {
    const platform = dummyPlatform()
    using importPublicJwk = vi.spyOn(platform, 'importPublicJwk')
    await expect(
      verifyJwtWithEmbeddedJwk(
        await proof(signer(), { jwk }),
        options({ platform }),
      ),
    ).rejects.toBeInstanceOf(JwsInvalidError)
    expect(importPublicJwk).not.toHaveBeenCalled()
  })

  it('only counts `true` from an imported key whose verifyJws is overridden', async () => {
    const platform: JwkPlatform = {
      ...dummyPlatform(),
      importPublicJwk: (jwk, opts) =>
        new NonBooleanKey({ ...(jwk as object), ...opts } as Jwk),
    }
    // Signed by another key than the one it embeds
    const forger = new DummyKey(dummyJwk('P-256', {}, 'forger'))
    const token = await proof(forger, { jwk: signer().bareJwk })
    await expect(
      verifyJwtWithEmbeddedJwk(token, options({ platform })),
    ).rejects.toBeInstanceOf(JwsSignatureError)
  })

  describe('embedded key policy', () => {
    const key = signer()
    const bare = key.bareJwk as Record<string, string>
    const { d } = dummyJwk('P-256', {}, 'dpop:P-256') as { d: string }
    const rsaBare = signer('RSA').bareJwk as Record<string, string>

    test.each([
      { note: 'its private key ("d")', jwk: { ...bare, d } },
      { note: 'a "k"', jwk: { ...bare, k: b64u(32) } },
      { note: 'a "p"', jwk: { ...bare, p: b64u(128) } },
      { note: 'a "priv"', jwk: { ...bare, priv: b64u(32) } },
      { note: 'a null "d"', jwk: { ...bare, d: null } },
      { note: '"use": "enc"', jwk: { ...bare, use: 'enc' } },
      {
        note: '"key_ops" without "verify"',
        jwk: { ...bare, key_ops: ['encrypt'] },
      },
      { note: 'a private "key_ops"', jwk: { ...bare, key_ops: ['sign'] } },
      { note: 'a padded "x"', jwk: { ...bare, x: `${bare.x}=` } },
      { note: 'an "x" too short', jwk: { ...bare, x: b64u(31) } },
      { note: 'an "alg" of another curve', jwk: { ...bare, alg: 'ES384' } },
      { note: 'an unknown "kty"', jwk: { ...bare, kty: 'XYZ' } },
      {
        note: 'an Ed448 key',
        jwk: { kty: 'OKP', crv: 'Ed448', x: b64u(57) },
        alg: 'EdDSA',
      },
      {
        note: 'an X25519 key',
        jwk: { kty: 'OKP', crv: 'X25519', x: b64u(32) },
        alg: 'EdDSA',
      },
      {
        note: 'a 1024 bit RSA key',
        jwk: { ...rsaBare, n: Buffer.alloc(128, 0xff).toString('base64url') },
        alg: 'RS256',
      },
      {
        note: 'a 4104 bit RSA key',
        jwk: { ...rsaBare, n: Buffer.alloc(513, 0xff).toString('base64url') },
        alg: 'RS256',
      },
      {
        note: 'an RSA exponent of 3',
        jwk: { ...rsaBare, e: 'Aw' },
        alg: 'RS256',
      },
      {
        note: 'a multi-prime RSA key',
        jwk: { ...rsaBare, oth: [] },
        alg: 'RS256',
      },
      {
        note: 'an AKP key without "alg"',
        jwk: { kty: 'AKP', pub: b64u(1312) },
        alg: 'ML-DSA-44',
      },
      {
        note: 'an ML-DSA-65 "alg" with an ML-DSA-44 key',
        jwk: { kty: 'AKP', alg: 'ML-DSA-65', pub: b64u(1312) },
        alg: 'ML-DSA-44',
      },
    ])(
      'rejects an embedded key with $note, before importing it',
      async ({ jwk, alg = 'ES256' }) => {
        const platform = dummyPlatform()
        using importPublicJwk = vi.spyOn(platform, 'importPublicJwk')
        await expect(
          verifyJwtWithEmbeddedJwk(
            await proof(key, { alg, jwk }),
            options({ platform }),
          ),
        ).rejects.toSatisfy((err) => {
          assert(err instanceof JwsInvalidError)
          expect(err.code).toBe('ERR_JWS_INVALID')
          expect(err.cause).toBeInstanceOf(JwkError)
          // Messages never echo key values
          expect(`${err.message} ${JSON.stringify(err)}`).not.toContain(bare.x)
          return true
        })
        expect(importPublicJwk).not.toHaveBeenCalled()
      },
    )

    it('reports a schema failure with its cause', async () => {
      await expect(
        verifyJwtWithEmbeddedJwk(
          await proof(key, { jwk: { ...bare, x: b64u(31) } }),
          options(),
        ),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof JwsInvalidError)
        assert(err.cause instanceof JwkError)
        expect(err.cause.cause).toBeInstanceOf(ValidationError)
        return true
      })
    })

    test.each([
      {
        note: 'EdDSA, with a key bound to Ed25519',
        type: 'Ed25519',
        jwkAlg: 'Ed25519',
        alg: 'EdDSA',
      },
      {
        note: 'Ed25519, with a key bound to EdDSA',
        type: 'Ed25519',
        jwkAlg: 'EdDSA',
        alg: 'Ed25519',
      },
      {
        note: 'PS256, with a key bound to RS256',
        type: 'RSA',
        jwkAlg: 'RS256',
        alg: 'PS256',
      },
      { note: 'ES256K, with a P-256 key', type: 'P-256', alg: 'ES256K' },
      { note: 'ES384, with a P-256 key', type: 'P-256', alg: 'ES384' },
      { note: 'ES256, with a secp256k1 key', type: 'secp256k1', alg: 'ES256' },
      { note: 'ES256, with an Ed25519 key', type: 'Ed25519', alg: 'ES256' },
      { note: 'EdDSA, with a P-256 key', type: 'P-256', alg: 'EdDSA' },
      { note: 'RS256, with a P-256 key', type: 'P-256', alg: 'RS256' },
      {
        note: 'ML-DSA-44, with an ML-DSA-65 key',
        type: 'ML-DSA-65',
        alg: 'ML-DSA-44',
      },
      { note: 'HS256, with a P-256 key', type: 'P-256', alg: 'HS256' },
      { note: 'HS256, with an RSA key', type: 'RSA', alg: 'HS256' },
      { note: 'HS256, with an Ed25519 key', type: 'Ed25519', alg: 'HS256' },
      { note: 'HS256, with an ML-DSA-44 key', type: 'ML-DSA-44', alg: 'HS256' },
      { note: 'none', type: 'P-256', alg: 'none' },
    ] as { note: string; type: DummyKeyType; jwkAlg?: string; alg: string }[])(
      'rejects $note, before importing it',
      async ({ type, jwkAlg, alg }) => {
        const key = signer(type)
        const jwk = jwkAlg ? { ...key.bareJwk, alg: jwkAlg } : key.bareJwk
        const platform = dummyPlatform()
        using importPublicJwk = vi.spyOn(platform, 'importPublicJwk')
        await expect(
          verifyJwtWithEmbeddedJwk(
            await proof(key, { alg, jwk }),
            options({ platform }),
          ),
        ).rejects.toSatisfy((err) => {
          assert(err instanceof JwsAlgorithmNotAllowedError)
          expect(err.code).toBe('ERR_JOSE_ALG_NOT_ALLOWED')
          return true
        })
        expect(importPublicJwk).not.toHaveBeenCalled()
      },
    )

    it('rejects an "alg" not in the "algorithms" option', async () => {
      const token = await proof(signer('Ed25519'), { alg: 'EdDSA' })
      await expect(
        verifyJwtWithEmbeddedJwk(token, options({ algorithms: ['Ed25519'] })),
      ).rejects.toBeInstanceOf(JwsAlgorithmNotAllowedError)
    })
  })

  // A JwkError while using the peer's key is the token's fault, as far as
  // the verifier can tell: it becomes a JwtVerifyError, keeping its cause.
  describe('peer key failures', () => {
    const platformWith = (
      importPublicJwk: JwkPlatform['importPublicJwk'],
    ): JwkPlatform => ({ ...dummyPlatform(), importPublicJwk })

    test.each([
      {
        note: 'throws a JwkError',
        cause: new JwkError('bad key'),
        async: false,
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
      {
        note: 'throws a JwkUnsupportedError',
        cause: new JwkUnsupportedError('unsupported'),
        async: false,
        error: JwsUnsupportedError,
        code: 'ERR_JOSE_NOT_SUPPORTED',
      },
      {
        note: 'throws a raw error',
        cause: new TypeError('platform failure'),
        async: false,
        error: JwsInvalidError,
        code: 'ERR_JWS_INVALID',
      },
    ])('import $note: a $error.name', async ({ cause, async, error, code }) => {
      const platform = platformWith(() => {
        if (async) return Promise.reject(cause)
        throw cause
      })
      await expect(
        verifyJwtWithEmbeddedJwk(await proof(signer()), options({ platform })),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof error)
        assert(err instanceof JwtVerifyError)
        expect(err).not.toBeInstanceOf(JoseInternalError)
        expect(err.code).toBe(code)
        expect(err.cause).toBe(cause)
        return true
      })
    })

    it('verify throws a raw error: a JwsInvalidError', async () => {
      const token = await proof(signer())
      const cause = new Error('platform failure')
      using _ = vi
        .spyOn(DummyKey.prototype, 'verifyBytes')
        .mockImplementation(() => {
          throw cause
        })
      await expect(
        verifyJwtWithEmbeddedJwk(token, options()),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof JwsInvalidError)
        // JwsKey wraps it in a JwkError (verify stage), which is converted
        assert(err.cause instanceof JwkError)
        expect(err.cause.cause).toBe(cause)
        return true
      })
    })

    it('verify throws a JwkUnsupportedError: a JwsUnsupportedError', async () => {
      const token = await proof(signer())
      const cause = new JwkUnsupportedError()
      using _ = vi
        .spyOn(DummyKey.prototype, 'verifyBytes')
        .mockImplementation(() => {
          throw cause
        })
      await expect(
        verifyJwtWithEmbeddedJwk(token, options()),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof JwsUnsupportedError)
        expect(err.cause).toBe(cause)
        return true
      })
    })

    it('verify returns false: a JwsSignatureError', async () => {
      const token = await proof(signer())
      const signature = signatureOf(token)
      signature[0] ^= 1
      await expect(
        verifyJwtWithEmbeddedJwk(withSignature(token, signature), options()),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof JwsSignatureError)
        expect(err.code).toBe('ERR_JWS_SIGNATURE_VERIFICATION_FAILED')
        return true
      })
    })

    it('rejects a token signed by another key', async () => {
      const other = new DummyKey(dummyJwk('P-256', {}, 'other'))
      const token = await proof(signer(), { jwk: other.bareJwk })
      await expect(
        verifyJwtWithEmbeddedJwk(token, options()),
      ).rejects.toBeInstanceOf(JwsSignatureError)
    })
  })

  // The digest's input is canonical bytes no key can make it reject: its
  // failure is a platform fault.
  describe('digest failures', () => {
    test.each([
      { note: 'a raw error', cause: new Error('platform failure') },
      { note: 'a JwkError', cause: new JwkError('platform failure') },
    ])('let $note through as a JwkError', async ({ cause }) => {
      const platform = dummyPlatform()
      using _ = vi.spyOn(platform, 'digest').mockImplementation(() => {
        throw cause
      })
      await expect(
        verifyJwtWithEmbeddedJwk(await proof(signer()), options({ platform })),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof JwkError)
        expect(err).not.toBeInstanceOf(JwtVerifyError)
        if (cause instanceof JwkError) expect(err).toBe(cause)
        else expect(err.cause).toBe(cause)
        return true
      })
    })

    it('never happen for a rejected token', async () => {
      const platform = dummyPlatform()
      using digest = vi.spyOn(platform, 'digest')

      const token = await proof(signer(), {}, { ...CLAIMS, iat: NOW_S - 120 })
      await expect(
        verifyJwtWithEmbeddedJwk(token, options({ platform })),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof JwtExpiredError)
        expect(err.claim).toBe('iat')
        return true
      })

      const signature = signatureOf(token)
      signature[0] ^= 1
      await expect(
        verifyJwtWithEmbeddedJwk(
          withSignature(token, signature),
          options({ platform }),
        ),
      ).rejects.toBeInstanceOf(JwsSignatureError)

      expect(digest).not.toHaveBeenCalled()
    })
  })

  describe('hostile tokens', () => {
    const encode = (json: string) => Buffer.from(json).toString('base64url')
    const nested = (depth: number) => '['.repeat(depth) + ']'.repeat(depth)
    const bare = JSON.stringify(signer().bareJwk)
    const payload = encode(JSON.stringify(CLAIMS))
    const signature = Buffer.alloc(64).toString('base64url')

    test.each([
      {
        note: 'in the header',
        header: `{"alg":"ES256","typ":"dpop+jwt","jwk":${bare},"x":${nested(12_000)}}`,
        error: JwsSignatureError,
      },
      {
        note: 'in the "jwk" header',
        header: `{"alg":"ES256","typ":"dpop+jwt","jwk":{"kty":"EC","crv":"P-256","x":${nested(12_000)}}}`,
        error: JwsInvalidError,
      },
    ])(
      'rejects 12,000 levels of nesting $note without overflowing the stack',
      async ({ header, error }) => {
        const token = `${encode(header)}.${payload}.${signature}`
        expect(token.length).toBeLessThanOrEqual(32 * 1024)
        await expect(
          verifyJwtWithEmbeddedJwk(token, options()),
        ).rejects.toSatisfy((err) => {
          expect(err).not.toBeInstanceOf(RangeError)
          assert(err instanceof JwtVerifyError)
          expect(err).toBeInstanceOf(error)
          return true
        })
      },
    )

    it('rejects a token over 32 KiB before decoding it', async () => {
      const token = await proof(signer(), { padding: 'x'.repeat(24 * 1024) })
      expect(token.length).toBeGreaterThan(32 * 1024)
      const platform = dummyPlatform()
      using importPublicJwk = vi.spyOn(platform, 'importPublicJwk')
      await expect(
        verifyJwtWithEmbeddedJwk(token, options({ platform })),
      ).rejects.toBeInstanceOf(JwsInvalidError)
      expect(importPublicJwk).not.toHaveBeenCalled()
    })
  })
})
