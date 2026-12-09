import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { assert, describe, expect, it, test, vi } from 'vitest'
import {
  type Jwk,
  JwkError,
  JwkUnsupportedError,
  type JwsAlgorithm,
  JwtCreateError,
  base64urlDecode,
  base64urlEncode,
  verifyJwtWithEmbeddedJwk,
} from '@atproto/jwk'
import {
  type ImportKeyOptions,
  type WebcryptoKey,
  WebcryptoKeyPairKey,
  generateKey,
  getSupportedAlgorithms,
  importKey,
  importPublicJwk,
  jwkPlatform,
} from '@atproto/jwk-webcrypto'

const { subtle } = globalThis.crypto
const VERIFY = { typ: null, audience: null } as const
const ISSUER = 'https://issuer.example'
const DPOP_TYP = 'dpop+jwt'

// Asymmetric algorithms of each key type the running Node supports
const KEY_PAIR_ALGS = (
  ['ES256', 'PS256', 'Ed25519', 'ML-DSA-44'] as const
).filter((alg) => getSupportedAlgorithms().includes(alg))

const claims = () => ({ iss: ISSUER, exp: Math.floor(Date.now() / 1e3) + 60 })

// A DPoP proof, as signed with the key
const proof = (key: WebcryptoKey, alg: JwsAlgorithm = key.algorithms[0]) =>
  key.createJwt(
    { alg, typ: DPOP_TYP, jwk: key.bareJwk },
    {
      iat: Math.floor(Date.now() / 1e3),
      jti: randomUUID(),
      htm: 'POST',
      htu: `${ISSUER}/oauth/token`,
    },
  )

const verifyProof = (token: string, algorithms: readonly JwsAlgorithm[]) =>
  verifyJwtWithEmbeddedJwk(token, {
    platform: jwkPlatform,
    algorithms,
    typ: DPOP_TYP,
    maxTokenAge: 60,
  })

const secret = (length: number) =>
  base64urlEncode(crypto.getRandomValues(new Uint8Array(length)))

/** A key pair as other libraries (e.g. jose) generate it for IndexedDB */
async function generateCryptoKeyPair(
  algorithm: AlgorithmIdentifier | RsaHashedKeyGenParams | EcKeyGenParams,
): Promise<CryptoKeyPair> {
  return (await subtle.generateKey(algorithm, false, [
    'sign',
    'verify',
  ])) as CryptoKeyPair
}

/** Spies on every WebCrypto operation */
function spyOnSubtle() {
  const spies = [
    vi.spyOn(subtle, 'importKey'),
    vi.spyOn(subtle, 'exportKey'),
    vi.spyOn(subtle, 'generateKey'),
    vi.spyOn(subtle, 'sign'),
    vi.spyOn(subtle, 'verify'),
    vi.spyOn(subtle, 'digest'),
  ]
  return {
    expectNoCall() {
      for (const spy of spies) expect(spy).not.toHaveBeenCalled()
    },
    [Symbol.dispose]() {
      for (const spy of spies) spy.mockRestore()
    },
  }
}

/** A CryptoKey look-alike, for algorithms that must not reach WebCrypto */
function fakeCryptoKeyPair(algorithm: object): CryptoKeyPair {
  return {
    privateKey: {
      type: 'private',
      extractable: false,
      usages: ['sign'],
      algorithm,
    },
    publicKey: {
      type: 'public',
      extractable: true,
      usages: ['verify'],
      algorithm,
    },
  } as unknown as CryptoKeyPair
}

describe(generateKey, () => {
  test.each(KEY_PAIR_ALGS)('generates a %s key pair', async (alg) => {
    const key = await generateKey([alg], { kid: 'key-1' })

    assert(key instanceof WebcryptoKeyPairKey)
    expect(key.kid).toBe('key-1')
    expect(key.algorithms).toContain(alg)
    expect(key.isPrivate).toBe(true)
    // The private key cannot be exported: the JWK is the public one
    expect(key.privateJwk).toBeUndefined()
    expect(key.cryptoKeyPair.privateKey.extractable).toBe(false)
    expect(key.cryptoKeyPair.privateKey.usages).toEqual(['sign'])
    expect(key.cryptoKeyPair.publicKey.usages).toEqual(['verify'])
    for (const member of ['d', 'priv', 'key_ops', 'ext']) {
      expect(key.jwk).not.toHaveProperty(member)
    }
    expect(key.publicJwk).toMatchObject(key.bareJwk!)
    expect(key.matches({ usage: 'sign', alg })).toBe(true)

    const jwt = await key.createJwt({ alg }, claims())
    await expect(key.verifyJwt(jwt, VERIFY)).resolves.toHaveProperty(
      'payload.iss',
      ISSUER,
    )
  })

  it('gives no default "kid"', async () => {
    const key = await generateKey(['ES256'])
    expect(key.kid).toBeUndefined()
  })

  test.each(['Ed25519', 'EdDSA'])(
    'generates %s keys without "alg"',
    async (alg) => {
      const key = await generateKey([alg])
      expect(key.alg).toBeUndefined()
      expect(key.algorithms).toEqual(['Ed25519', 'EdDSA'])
    },
  )

  it('generates an extractable key on request', async () => {
    const key = await generateKey(['ES256'], {
      kid: 'key-1',
      extractable: true,
    })

    expect(key).not.toBeInstanceOf(WebcryptoKeyPairKey)
    expect(key.privateJwk).toEqual({
      kty: 'EC',
      crv: 'P-256',
      x: expect.any(String),
      y: expect.any(String),
      d: expect.any(String),
      alg: 'ES256',
      kid: 'key-1',
    })

    const copy = await importKey(key.privateJwk!)
    const jwt = await copy.createJwt({ alg: 'ES256' }, claims())
    await expect(key.verifyJwt(jwt, VERIFY)).resolves.toBeDefined()
  })

  test.each([
    { alg: 'HS256', length: 32 },
    { alg: 'HS384', length: 48 },
    { alg: 'HS512', length: 64 },
  ] as const)(
    'generates $alg secrets as long as the hash',
    async ({ alg, length }) => {
      const key = await generateKey([alg])
      const { privateJwk } = key
      assert(privateJwk?.kty === 'oct')
      expect(privateJwk.alg).toBe(alg)
      expect(base64urlDecode(privateJwk.k)).toHaveLength(length)
      expect(privateJwk).not.toHaveProperty('key_ops')
      expect(privateJwk).not.toHaveProperty('ext')
    },
  )

  it('tries the next algorithm when generating a key fails', async () => {
    using generate = vi
      .spyOn(subtle, 'generateKey')
      .mockRejectedValueOnce(new DOMException('Failed', 'OperationError'))

    const key = await generateKey(['ES256', 'ES256', 'ES384'])
    expect(key.algorithms).toEqual(['ES384'])
    expect(generate).toHaveBeenCalledTimes(2)
  })

  it('throws a JwkError when generating a key fails for each algorithm', async () => {
    const failure = new DOMException('Failed', 'OperationError')
    using _ = vi.spyOn(subtle, 'generateKey').mockRejectedValue(failure)

    await expect(generateKey(['ES256'])).rejects.toSatisfy((err) => {
      assert(err instanceof JwkError)
      expect(err).not.toBeInstanceOf(JwkUnsupportedError)
      expect(err.cause).toBe(failure)
      return true
    })
    await expect(generateKey(['ES256', 'PS256'])).rejects.toSatisfy((err) => {
      assert(err instanceof JwkError)
      assert(err.cause instanceof AggregateError)
      expect(err.cause.errors).toEqual([failure, failure])
      return true
    })
  })

  it('throws JwkUnsupportedError without calling WebCrypto', async () => {
    using spies = spyOnSubtle()
    await expect(
      generateKey(['ES256K', 'Ed448', 'none']),
    ).rejects.toBeInstanceOf(JwkUnsupportedError)
    spies.expectNoCall()
  })
})

describe(WebcryptoKeyPairKey, () => {
  test.each(KEY_PAIR_ALGS)(
    'restores a %s key from its CryptoKeyPair',
    async (alg) => {
      const key = await generateKey([alg])
      assert(key instanceof WebcryptoKeyPairKey)
      const restored = await importKey(key.cryptoKeyPair, { kid: 'key-1' })

      assert(restored instanceof WebcryptoKeyPairKey)
      expect(restored.kid).toBe('key-1')
      expect(restored.algorithms).toEqual(key.algorithms)
      expect(restored.bareJwk).toEqual(key.bareJwk)
      expect(restored.privateJwk).toBeUndefined()

      const { jkt } = await verifyProof(
        await proof(restored),
        restored.algorithms,
      )
      expect(jkt).toBe(await key.deriveJwkThumbprint())
    },
  )

  it('makes DPoP proofs that verify with their embedded JWK', async () => {
    const key = await generateKey(['ES256'], { kid: 'key-1' })

    const result = await verifyProof(await proof(key), ['ES256'])
    expect(result.protectedHeader).toMatchObject({ alg: 'ES256', kid: 'key-1' })
    expect(result.jwk).toEqual(key.bareJwk)
    expect(result.jkt).toBe(await key.deriveJwkThumbprint())
  })

  // WebCrypto cannot verify with a private key
  test.each(['ES256', 'PS256'])(
    'verifies the %s JWTs it signs with the public key',
    async (alg) => {
      const key = await generateKey([alg])
      assert(key instanceof WebcryptoKeyPairKey)
      const jwt = await key.createJwt({ alg: alg as JwsAlgorithm }, claims())

      using verify = vi.spyOn(subtle, 'verify')
      await expect(key.verifyJwt(jwt, VERIFY)).resolves.toHaveProperty(
        'payload.iss',
        ISSUER,
      )
      expect(verify).toHaveBeenCalledOnce()
      expect(verify.mock.calls[0][1]).toBe(key.cryptoKeyPair.publicKey)
    },
  )

  it('only signs with its own algorithm', async () => {
    const key = await generateKey(['ES256'])
    await expect(proof(key, 'ES384')).rejects.toBeInstanceOf(JwkError)
  })

  it('binds an RSA pair to the hash of its CryptoKey', async () => {
    const pair = await generateCryptoKeyPair({
      name: 'RSASSA-PKCS1-v1_5',
      hash: 'SHA-256',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
    })
    const key = await importKey(pair)
    expect(key.algorithms).toEqual(['RS256'])
    await expect(
      key.createJwt({ alg: 'RS512' }, claims()),
    ).rejects.toBeInstanceOf(JwkError)
  })

  describe('constructor', () => {
    // As a JavaScript caller could
    const construct = (jwk: unknown, pair: unknown) =>
      // @ts-expect-error: the constructor is private
      new WebcryptoKeyPairKey(jwk, pair)

    type Keys = { rsa: WebcryptoKeyPairKey; ec: WebcryptoKeyPairKey }

    test.each([
      {
        note: 'its own JWK and pair',
        args: ({ rsa }: Keys) => [rsa.jwk, rsa.cryptoKeyPair],
      },
      {
        note: 'a JWK without "alg"',
        args: ({ rsa }: Keys) => [
          { ...rsa.jwk, alg: undefined },
          rsa.cryptoKeyPair,
        ],
      },
      {
        note: 'a JWK with "key_ops"',
        args: ({ rsa }: Keys) => [rsa.publicJwk, rsa.cryptoKeyPair],
      },
      {
        note: 'the JWK of another key type',
        args: ({ rsa, ec }: Keys) => [ec.jwk, rsa.cryptoKeyPair],
      },
      {
        note: 'objects that are not CryptoKeys',
        args: ({ rsa }: Keys) => [rsa.jwk, { privateKey: 1, publicKey: 2 }],
      },
      { note: 'no JWK', args: ({ rsa }: Keys) => [null, rsa.cryptoKeyPair] },
    ])('throws a JwkError for $note', async ({ args }) => {
      const rsa = await generateKey(['RS256'])
      const ec = await generateKey(['ES256'])
      assert(rsa instanceof WebcryptoKeyPairKey)
      assert(ec instanceof WebcryptoKeyPairKey)
      const [jwk, pair] = args({ rsa, ec })
      expect(() => construct(jwk, pair)).toThrow(JwkError)
    })
  })

  test.each([
    {
      note: 'ECDSA',
      algorithm: { name: 'ECDSA', namedCurve: 'P-384' },
      alg: 'ES384',
    },
    {
      note: 'RSA-PSS',
      algorithm: {
        name: 'RSA-PSS',
        hash: 'SHA-512',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
      },
      alg: 'PS512',
    },
    {
      note: 'RSASSA-PKCS1-v1_5',
      algorithm: {
        name: 'RSASSA-PKCS1-v1_5',
        hash: 'SHA-256',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
      },
      alg: 'RS256',
    },
    { note: 'Ed25519', algorithm: { name: 'Ed25519' }, alg: undefined },
  ])(
    'loads a non-extractable $note pair generated elsewhere',
    async ({ algorithm, alg }) => {
      const pair = await generateCryptoKeyPair(algorithm)
      const key = await importKey(pair, { kid: 'key-1' })

      assert(key instanceof WebcryptoKeyPairKey)
      expect(key.alg).toBe(alg)
      expect(key.kid).toBe('key-1')
      const token = await proof(key)
      await expect(verifyProof(token, key.algorithms)).resolves.toBeDefined()
    },
  )

  test.each(['Ed25519', 'EdDSA'] as const)(
    'binds an Ed25519 pair to "%s"',
    async (alg) => {
      const pair = await generateCryptoKeyPair({ name: 'Ed25519' })
      const key = await importKey(pair, { alg })
      expect(key.algorithms).toEqual([alg])
    },
  )

  it('rejects an "alg" option the pair cannot use', async () => {
    const pair = await generateCryptoKeyPair({
      name: 'ECDSA',
      namedCurve: 'P-256',
    })
    await expect(importKey(pair, { alg: 'ES384' })).rejects.toBeInstanceOf(
      JwkError,
    )
  })

  test.each([
    { note: 'Ed448', algorithm: { name: 'Ed448' } },
    { note: 'secp256k1', algorithm: { name: 'ECDSA', namedCurve: 'K-256' } },
    {
      note: 'SHA-1 RSA',
      algorithm: { name: 'RSASSA-PKCS1-v1_5', hash: { name: 'SHA-1' } },
    },
    { note: 'ECDH', algorithm: { name: 'ECDH', namedCurve: 'P-256' } },
  ])(
    'rejects a pair of an unsupported algorithm ($note) before any WebCrypto call',
    async ({ algorithm }) => {
      using spies = spyOnSubtle()
      await expect(
        importKey(fakeCryptoKeyPair(algorithm)),
      ).rejects.toBeInstanceOf(JwkUnsupportedError)
      spies.expectNoCall()
    },
  )

  it('rejects a pair whose keys cannot sign and verify', async () => {
    const pair = (await subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveBits'],
    )) as CryptoKeyPair
    await expect(importKey(pair)).rejects.toBeInstanceOf(JwkError)
  })

  it('rejects a pair of two different algorithms', async () => {
    const ec = await generateCryptoKeyPair({
      name: 'ECDSA',
      namedCurve: 'P-256',
    })
    const ed = await generateCryptoKeyPair({ name: 'Ed25519' })
    await expect(
      importKey({ privateKey: ed.privateKey, publicKey: ec.publicKey }),
    ).rejects.toBeInstanceOf(JwkError)
  })

  // e.g. a corrupted IndexedDB record
  test.each(KEY_PAIR_ALGS)(
    'rejects a %s pair whose keys belong to two different pairs',
    async (alg) => {
      const a = await generateKey([alg])
      const b = await generateKey([alg])
      assert(a instanceof WebcryptoKeyPairKey)
      assert(b instanceof WebcryptoKeyPairKey)

      await expect(
        importKey({
          privateKey: a.cryptoKeyPair.privateKey,
          publicKey: b.cryptoKeyPair.publicKey,
        }),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof JwkError)
        expect(err).not.toBeInstanceOf(JwkUnsupportedError)
        expect(err.message).toBe('The private and public keys do not match')
        return true
      })
    },
  )

  it('checks a pair by signing and verifying once', async () => {
    const pair = await generateCryptoKeyPair({
      name: 'ECDSA',
      namedCurve: 'P-256',
    })

    using sign = vi.spyOn(subtle, 'sign')
    using verify = vi.spyOn(subtle, 'verify')
    await importKey(pair)
    expect(sign).toHaveBeenCalledOnce()
    expect(sign.mock.calls[0][1]).toBe(pair.privateKey)
    expect(verify).toHaveBeenCalledOnce()
    expect(verify.mock.calls[0][1]).toBe(pair.publicKey)
  })

  test.each([
    {
      note: 'two public keys',
      pair: (p: CryptoKeyPair) => ({
        privateKey: p.publicKey,
        publicKey: p.publicKey,
      }),
    },
    {
      note: 'two private keys',
      pair: (p: CryptoKeyPair) => ({
        privateKey: p.privateKey,
        publicKey: p.privateKey,
      }),
    },
    { note: 'plain objects', pair: () => ({ privateKey: {}, publicKey: {} }) },
  ])('rejects $note', async ({ pair }) => {
    const ec = await generateCryptoKeyPair({
      name: 'ECDSA',
      namedCurve: 'P-256',
    })
    await expect(
      importKey(pair(ec) as unknown as CryptoKeyPair),
    ).rejects.toBeInstanceOf(JwkError)
  })

  describe('JWK of the exported public key', () => {
    test.each([
      {
        note: 'EC, without "alg" (Safari, Node.js)',
        algorithm: { name: 'ECDSA', namedCurve: 'P-256' },
        exportedAlg: undefined,
        alg: 'ES256',
        algorithms: ['ES256'],
      },
      {
        note: 'EC, with "alg" (Firefox)',
        algorithm: { name: 'ECDSA', namedCurve: 'P-256' },
        exportedAlg: 'ES256',
        alg: 'ES256',
        algorithms: ['ES256'],
      },
      {
        note: 'RSA, from the CryptoKey',
        algorithm: {
          name: 'RSA-PSS',
          hash: 'SHA-384',
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
        },
        exportedAlg: undefined,
        alg: 'PS384',
        algorithms: ['PS384'],
      },
      {
        note: 'Ed25519, without the "alg" every runtime exports',
        algorithm: { name: 'Ed25519' },
        exportedAlg: 'Ed25519',
        alg: undefined,
        algorithms: ['Ed25519', 'EdDSA'],
      },
    ])('$note', async ({ algorithm, exportedAlg, alg, algorithms }) => {
      const pair = await generateCryptoKeyPair(algorithm)
      const exported = await subtle.exportKey('jwk', pair.publicKey)
      using _ = vi.spyOn(subtle, 'exportKey').mockResolvedValueOnce({
        ...exported,
        alg: exportedAlg,
        key_ops: ['verify'],
        ext: true,
      })

      const key = await importKey(pair, { kid: 'key-1' })
      expect(key.alg).toBe(alg)
      expect(key.algorithms).toEqual(algorithms)
      expect(key.kid).toBe('key-1')
      expect(key.jwk).toEqual({
        ...key.bareJwk,
        ...(alg && { alg }),
        kid: 'key-1',
      })
    })
  })
})

describe(importKey, () => {
  it('verifies the HS256 JWTs of a secret restricted to signing', async () => {
    const key = await importKey({
      kty: 'oct',
      k: secret(32),
      alg: 'HS256',
      key_ops: ['sign'],
      kid: 'secret',
    })
    const jwt = await key.createJwt({ alg: 'HS256' }, claims())
    await expect(key.verifyJwt(jwt, VERIFY)).resolves.toHaveProperty(
      'payload.iss',
      ISSUER,
    )
  })

  // WebCrypto cannot verify with a private key
  test.each(['ES256', 'PS256'] as const)(
    'verifies the %s JWTs of a private key with its public key',
    async (alg) => {
      const { privateJwk } = await generateKey([alg], { extractable: true })
      const key = await importKey(privateJwk!)
      expect(key).not.toBeInstanceOf(WebcryptoKeyPairKey)
      expect(key.isPrivate).toBe(true)
      const jwt = await key.createJwt({ alg }, claims())

      using verify = vi.spyOn(subtle, 'verify')
      await expect(key.verifyJwt(jwt, VERIFY)).resolves.toHaveProperty(
        'payload.iss',
        ISSUER,
      )
      expect(verify.mock.calls[0][1]).toHaveProperty('type', 'public')
    },
  )

  it('imports a JWK as JSON', async () => {
    const jwk = { kty: 'oct', k: secret(32), kid: 'secret' }
    const key = await importKey(JSON.stringify(jwk))
    expect(key.kid).toBe('secret')
    expect(key.algorithms).toEqual(['HS256'])
  })

  it('imports each algorithm of a key on first use', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const jwk = privateKey.export({ format: 'jwk' }) as Jwk

    using importSpy = vi.spyOn(subtle, 'importKey')
    const key = await importKey(jwk)
    expect(key.algorithms).toHaveLength(6)
    // Its first algorithm, to sign and to verify (key pair check)
    expect(key.algorithms[0]).toBe('PS256')
    expect(importSpy).toHaveBeenCalledTimes(2)

    const jwt = await key.createJwt({ alg: 'PS256' }, claims())
    await key.verifyJwt(jwt, VERIFY)
    expect(importSpy).toHaveBeenCalledTimes(2)
    await key.createJwt({ alg: 'RS512' }, claims())
    await key.createJwt({ alg: 'RS512' }, claims())
    expect(importSpy).toHaveBeenCalledTimes(3)
  })

  // Node.js 22 imports such an RSA JWK, and signs with its private members
  test.each(KEY_PAIR_ALGS)(
    'rejects a private %s JWK whose public members are those of another key',
    async (alg) => {
      const { privateJwk } = await generateKey([alg], { extractable: true })
      const other = await generateKey([alg], { extractable: true })
      const jwk = { ...privateJwk!, ...other.bareJwk! } as Jwk

      await expect(importKey(jwk)).rejects.toSatisfy((err) => {
        assert(err instanceof JwkError)
        expect(err).not.toBeInstanceOf(JwkUnsupportedError)
        return true
      })
    },
  )

  it('checks a private key by signing and verifying once', async () => {
    const { privateJwk } = await generateKey(['ES256'], { extractable: true })

    using sign = vi.spyOn(subtle, 'sign')
    using verify = vi.spyOn(subtle, 'verify').mockResolvedValueOnce(false)
    await expect(importKey(privateJwk!)).rejects.toThrow(
      new JwkError('The private and public keys do not match'),
    )
    expect(sign).toHaveBeenCalledOnce()
    expect(verify).toHaveBeenCalledOnce()
    expect(verify.mock.calls[0][1]).toHaveProperty('type', 'public')
  })

  it('does not check a public key or a secret', async () => {
    const key = await generateKey(['ES256'])
    using sign = vi.spyOn(subtle, 'sign')
    using verify = vi.spyOn(subtle, 'verify')
    await importPublicJwk(key.jwk)
    await importKey(key.jwk)
    await importKey({ kty: 'oct', k: secret(32) })
    expect(sign).not.toHaveBeenCalled()
    expect(verify).not.toHaveBeenCalled()
  })

  test.each([
    { note: 'its own "alg"', alg: 'HS256', options: {}, length: 31 },
    {
      note: 'the "alg" option',
      alg: undefined,
      options: { alg: 'HS384' },
      length: 47,
    },
    {
      note: 'an attempt to opt out',
      alg: 'HS512',
      options: { allowShortSecret: true },
      length: 63,
    },
  ])(
    'rejects a secret shorter than $note requires',
    async ({ alg, options, length }) => {
      await expect(
        importKey(
          { kty: 'oct', k: secret(length), ...(alg && { alg }) } as Jwk,
          options as ImportKeyOptions,
        ),
      ).rejects.toSatisfy((err) => {
        assert(err instanceof JwkError)
        expect(err).not.toBeInstanceOf(JwkUnsupportedError)
        return true
      })
    },
  )

  test.each([
    { note: 'kid', jwk: { kid: 'a' }, options: { kid: 'b' } },
    { note: 'alg', jwk: { alg: 'HS256' }, options: { alg: 'HS384' } },
  ] as const)(
    'rejects the "$note" option when the JWK contradicts it',
    async ({ jwk, options }) => {
      await expect(
        importKey({ kty: 'oct', k: secret(64), ...jwk } as Jwk, options),
      ).rejects.toBeInstanceOf(JwkError)
    },
  )

  it('binds a JWK to the "kid" and "alg" options', async () => {
    const key = await importKey(
      { kty: 'oct', k: secret(64) },
      { kid: 'secret', alg: 'HS384' },
    )
    expect(key.kid).toBe('secret')
    expect(key.algorithms).toEqual(['HS384'])
  })

  it('throws JwkUnsupportedError before any WebCrypto call', async () => {
    const { privateKey } = generateKeyPairSync('ec', {
      namedCurve: 'secp256k1',
    })
    const jwk = privateKey.export({ format: 'jwk' }) as Jwk
    const { d: _, ...publicJwk } = jwk as Jwk & { d: string }

    using spies = spyOnSubtle()
    await expect(importKey(jwk)).rejects.toBeInstanceOf(JwkUnsupportedError)
    await expect(importKey(jwk, { alg: 'ES256K' })).rejects.toBeInstanceOf(
      JwkUnsupportedError,
    )
    await expect(
      importPublicJwk(publicJwk, { alg: 'ES256K' }),
    ).rejects.toBeInstanceOf(JwkUnsupportedError)
    spies.expectNoCall()
  })
})

describe('WebCrypto failures', () => {
  const failure = () => new DOMException('Failed', 'OperationError')

  it('wraps a failed import in a JwkError', async () => {
    // A P-256 point that is not on the curve
    const coordinate = base64urlEncode(new Uint8Array(32).fill(1))
    const jwk = { kty: 'EC', crv: 'P-256', x: coordinate, y: coordinate }
    await expect(importPublicJwk(jwk, { alg: 'ES256' })).rejects.toSatisfy(
      (err) => {
        assert(err instanceof JwkError)
        expect(err).not.toBeInstanceOf(JwkUnsupportedError)
        expect(err.cause).toBeInstanceOf(DOMException)
        return true
      },
    )
  })

  it('wraps a failed export in a JwkError', async () => {
    const pair = await generateCryptoKeyPair({ name: 'Ed25519' })
    const cause = failure()
    using _ = vi.spyOn(subtle, 'exportKey').mockRejectedValueOnce(cause)
    await expect(importKey(pair)).rejects.toSatisfy((err) => {
      assert(err instanceof JwkError)
      expect(err.cause).toBe(cause)
      return true
    })
  })

  test.each([
    {
      note: 'private JWK',
      input: async () =>
        (await generateKey(['ES256'], { extractable: true })).privateJwk!,
    },
    {
      note: 'CryptoKeyPair',
      input: () =>
        generateCryptoKeyPair({ name: 'ECDSA', namedCurve: 'P-256' }),
    },
  ])('wraps a failed check of a $note in a JwkError', async ({ input }) => {
    const key = await input()
    const cause = failure()
    using _ = vi.spyOn(subtle, 'sign').mockRejectedValueOnce(cause)
    await expect(importKey(key)).rejects.toSatisfy((err) => {
      assert(err instanceof JwkError)
      expect(err.message).toBe('Unable to check the key pair')
      expect(err.cause).toBe(cause)
      return true
    })
  })

  it('wraps a failed signature in a JwtCreateError', async () => {
    const key = await generateKey(['ES256'])
    const cause = failure()
    using _ = vi.spyOn(subtle, 'sign').mockRejectedValueOnce(cause)
    await expect(key.createJwt({ alg: 'ES256' }, claims())).rejects.toSatisfy(
      (err) => {
        assert(err instanceof JwtCreateError)
        expect(err.cause).toBe(cause)
        return true
      },
    )
  })

  it('wraps a failed verification in a JwkError', async () => {
    const key = await generateKey(['ES256'])
    const jwt = await key.createJwt({ alg: 'ES256' }, claims())
    const cause = failure()
    using _ = vi.spyOn(subtle, 'verify').mockRejectedValueOnce(cause)
    await expect(key.verifyJwt(jwt, VERIFY)).rejects.toSatisfy((err) => {
      assert(err instanceof JwkError)
      expect(err.cause).toBe(cause)
      return true
    })
  })

  it('wraps a failed digest in a JwkError', async () => {
    const key = await generateKey(['ES256'])
    const cause = failure()
    using _ = vi.spyOn(subtle, 'digest').mockRejectedValue(cause)
    for (const digest of [
      () => key.deriveJwkThumbprint(),
      async () => jwkPlatform.digest('sha256', new Uint8Array(1)),
    ]) {
      await expect(digest()).rejects.toSatisfy((err) => {
        assert(err instanceof JwkError)
        expect(err.cause).toBe(cause)
        return true
      })
    }
  })
})
