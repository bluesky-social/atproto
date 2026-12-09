import {
  type KeyObject,
  constants,
  createSecretKey,
  generateKeyPair,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
} from 'node:crypto'
import { assert, describe, expect, it, test, vi } from 'vitest'
import {
  JwkError,
  JwkUnsupportedError,
  type JwsAlgorithm,
  JwsKey,
  JwsSignatureError,
  Keyset,
  base64urlEncode,
  isPrivateJwk,
} from '@atproto/jwk'
import {
  akpImportChecksPublicKey,
  getSupportedAlgorithms,
  isSupportedAlgorithm,
  privateJwkImportChecksPublicKey,
} from './capability.js'
import { digest } from './digest.js'
import { generateKey } from './generate-key.js'
import { importKey, importPublicJwk } from './import-key.js'
import { NodeAsymmetricKey, NodeSecretKey } from './node-key.js'

type AnyFunction = (...args: unknown[]) => unknown

// Spies that call through, to tell the synchronous form of node:crypto's sign
// and verify from the callback form (one more argument)
vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    sign: vi.fn(actual.sign as AnyFunction),
    verify: vi.fn(actual.verify as AnyFunction),
  }
})

// So that a test can stand in for a runtime that lacks an algorithm, or does
// not check key pairs
vi.mock('./capability.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    akpImportChecksPublicKey: vi.fn(
      actual.akpImportChecksPublicKey as AnyFunction,
    ),
    isSupportedAlgorithm: vi.fn(actual.isSupportedAlgorithm as AnyFunction),
    privateJwkImportChecksPublicKey: vi.fn(
      actual.privateJwkImportChecksPublicKey as AnyFunction,
    ),
  }
})

const VERIFY = { typ: null, audience: null } as const
const ISSUER = 'https://issuer.example'
const claims = () => ({ iss: ISSUER, exp: Math.floor(Date.now() / 1e3) + 60 })

// Every IANA "Private" JWK parameter
const PRIVATE_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k', 'priv']

const isSupported = (alg: JwsAlgorithm) =>
  getSupportedAlgorithms().includes(alg)

/** The JwsKey primitives, which are protected */
type Primitives = {
  signBytes(alg: JwsAlgorithm, input: Uint8Array): unknown
  verifyBytes(
    alg: JwsAlgorithm,
    input: Uint8Array,
    signature: Uint8Array,
  ): unknown
}
const primitives = (key: JwsKey) => key as unknown as Primitives

const generateRsaKey = (modulusLength: number) =>
  new Promise<KeyObject>((resolve, reject) => {
    generateKeyPair('rsa', { modulusLength }, (err, _publicKey, privateKey) => {
      if (err) reject(err)
      else resolve(privateKey)
    })
  })

const exportPem = (key: KeyObject, type: 'pkcs8' | 'spki' | 'sec1' | 'pkcs1') =>
  key.export({ format: 'pem', type } as never).toString()

const revokedProxy = () => {
  const { proxy, revoke } = Proxy.revocable({}, {})
  revoke()
  return proxy
}

describe('publicJwk', () => {
  test.for([
    { alg: 'RS256', publicMembers: ['alg', 'n', 'e'] },
    { alg: 'PS256', publicMembers: ['alg', 'n', 'e'] },
    { alg: 'ES256', publicMembers: ['alg', 'crv', 'x', 'y'] },
    { alg: 'ES384', publicMembers: ['alg', 'crv', 'x', 'y'] },
    { alg: 'ES512', publicMembers: ['alg', 'crv', 'x', 'y'] },
    { alg: 'ES256K', publicMembers: ['alg', 'crv', 'x', 'y'] },
    { alg: 'EdDSA', publicMembers: ['crv', 'x'] },
    { alg: 'ML-DSA-44', publicMembers: ['alg', 'pub'] },
  ] as const)('$alg', async ({ alg, publicMembers }, { skip }) => {
    if (!isSupported(alg)) skip()

    const key = await generateKey([alg], { kid: 'kid' })
    const privateJwk: Record<string, unknown> = { ...key.privateJwk }
    expect(isPrivateJwk(privateJwk)).toBe(true)

    expect(key.publicJwk).toStrictEqual({
      kty: privateJwk.kty,
      kid: 'kid',
      key_ops: ['verify'],
      ...Object.fromEntries(
        publicMembers.map((name) => [name, privateJwk[name]]),
      ),
    })
  })

  it('leaves out the prime factors of RSA keys', async () => {
    const key = await generateKey(['RS256'], { kid: 'kid' })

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

  it('rejects an RSA JWK with prime factors but no "d"', async () => {
    const rsaKey = await generateKey(['RS256'])
    const { d: _, ...jwk }: Record<string, unknown> = { ...rsaKey.privateJwk }
    expect(() => importKey(jwk)).toThrow(JwkError)
  })
})

describe('jwk', () => {
  it('is not affected by later changes to the JWK it was imported from', async () => {
    const { publicJwk } = await generateKey(['ES256'], { kid: 'kid' })
    const jwk: Record<string, unknown> = { ...publicJwk }
    const key = importKey(jwk)
    expect(key.isPrivate).toBe(false)

    jwk.d = 'd'
    expect(key.jwk).not.toHaveProperty('d')
    expect(key.publicJwk).not.toHaveProperty('d')
    expect(() => {
      ;(key.jwk as Record<string, unknown>).d = 'd'
    }).toThrow(TypeError)
  })
})

describe('signing and verifying', () => {
  test.for(getSupportedAlgorithms())('%s', async (alg) => {
    const key = await generateKey([alg], { kid: 'kid' })
    assert(key instanceof JwsKey)
    const jwt = await key.createJwt({ alg }, claims())
    const { payload } = await key.verifyJwt(jwt, VERIFY)
    expect(payload.iss).toBe(ISSUER)
  })

  test.for(getSupportedAlgorithms().filter((alg) => !alg.startsWith('HS')))(
    '%s, with the public key',
    async (alg) => {
      const key = await generateKey([alg])
      const publicKey = importPublicJwk(key.publicJwk, { alg })
      expect(publicKey).toBeInstanceOf(NodeAsymmetricKey)
      expect(publicKey.isPrivate).toBe(false)

      const jwt = await key.createJwt({ alg }, claims())
      await expect(publicKey.verifyJwt(jwt, VERIFY)).resolves.toBeDefined()
      // A public key cannot sign
      await expect(publicKey.createJwt({ alg }, claims())).rejects.toThrow(
        JwkError,
      )
    },
  )

  describe('PS256 signatures', () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const key = importKey(privateKey, { alg: 'PS256' })

    // Only a salt as long as the hash (RFC 7518 §3.5)
    test.each([
      {
        note: 'a salt as long as the hash',
        saltLength: constants.RSA_PSS_SALTLEN_DIGEST,
        valid: true,
      },
      {
        note: 'the longest salt',
        saltLength: constants.RSA_PSS_SALTLEN_MAX_SIGN,
        valid: false,
      },
      { note: 'no salt', saltLength: 0, valid: false },
    ])('with $note', async ({ saltLength, valid }) => {
      const jwt = await key.createJwt({ alg: 'PS256' }, claims())
      const input = jwt.slice(0, jwt.lastIndexOf('.'))
      const signature = sign('sha256', Buffer.from(input), {
        key: privateKey,
        padding: constants.RSA_PKCS1_PSS_PADDING,
        saltLength,
      })
      const result = key.verifyJwt(
        `${input}.${base64urlEncode(signature)}`,
        VERIFY,
      )
      if (valid) await expect(result).resolves.toBeDefined()
      else await expect(result).rejects.toBeInstanceOf(JwsSignatureError)
    })
  })

  describe('an Ed25519 key imported from PKCS#8', () => {
    const { privateKey } = generateKeyPairSync('ed25519')
    const key = importKey(exportPem(privateKey, 'pkcs8'), { kid: 'kid' })

    it('has both Ed25519 algorithms', () => {
      expect(key.algorithms).toEqual(['Ed25519', 'EdDSA'])
    })

    test.each([
      { note: 'Ed25519', alg: 'Ed25519' },
      { note: 'EdDSA', alg: 'EdDSA' },
    ] as const)('signs with $note', async ({ alg }) => {
      const jwt = await key.createJwt({ alg }, claims())
      const { protectedHeader, payload } = await key.verifyJwt(jwt, VERIFY)
      expect(protectedHeader).toEqual({ alg, kid: 'kid' })
      expect(payload.iss).toBe(ISSUER)
    })
  })

  it('signs with a private JWK that has a legacy "use" and no "alg"', async () => {
    using emitWarning = vi
      .spyOn(process, 'emitWarning')
      .mockImplementation(() => {})
    // As jose 5's exportJWK wrote them
    const generated = await generateKey(['ES256'], { kid: 'kid' })
    const { alg: _, ...privateJwk }: Record<string, unknown> = {
      ...generated.privateJwk,
    }

    // Turned into key_ops: ['sign'], with one warning per process
    const key = importKey({ ...privateJwk, use: 'sig' })
    importKey({ ...privateJwk, use: 'sig' })
    expect(emitWarning).toHaveBeenCalledOnce()
    expect(key.keyOps).toEqual(['sign'])
    expect(key.use).toBeUndefined()
    expect(key.algorithms).toEqual(['ES256'])

    const jwt = await key.createJwt({ alg: 'ES256' }, claims())
    const { payload } = await key.verifyJwt(jwt, VERIFY)
    expect(payload.iss).toBe(ISSUER)

    // A legacy key for encryption is one no JWS algorithm can use
    expect(() => importKey({ ...privateJwk, use: 'enc' })).toThrow(JwkError)
  })
})

describe(generateKey, () => {
  test.for(getSupportedAlgorithms())('%s', async (alg) => {
    const key = await generateKey(['none', alg, 'ES256'])
    // Bound to the algorithm, but for Ed25519 keys, usable under both of
    // their identifiers
    if (alg === 'Ed25519' || alg === 'EdDSA') {
      expect(key.alg).toBeUndefined()
      expect(key.algorithms).toEqual(['Ed25519', 'EdDSA'])
    } else {
      expect(key.alg).toBe(alg)
      expect(key.algorithms).toEqual([alg])
    }
    expect(key.privateJwk?.alg).toBe(key.alg)
    expect(key.kid).toBeUndefined()
  })

  // As long as the hash
  test.each([
    { note: 'HS256', alg: 'HS256', length: 32 },
    { note: 'HS384', alg: 'HS384', length: 48 },
    { note: 'HS512', alg: 'HS512', length: 64 },
  ] as const)(
    '$note makes a secret of $length bytes',
    async ({ alg, length }) => {
      const key = await generateKey([alg])
      expect(key).toBeInstanceOf(NodeSecretKey)
      expect(key.algorithms).toEqual([alg])
      const { k } = key.privateJwk as { k: string }
      expect(Buffer.from(k, 'base64url')).toHaveLength(length)
    },
  )

  it('throws JwkUnsupportedError without a supported algorithm', async () => {
    await expect(generateKey(['none', 'RSA-OAEP'])).rejects.toBeInstanceOf(
      JwkUnsupportedError,
    )
  })
})

describe(importKey, () => {
  describe('inputs', () => {
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const publicJwk = ec.publicKey.export({ format: 'jwk' })
    const privateJwk = ec.privateKey.export({ format: 'jwk' })

    test.each([
      { note: 'a private JWK', input: privateJwk, isPrivate: true },
      { note: 'a public JWK', input: publicJwk, isPrivate: false },
      {
        note: 'a JWK as JSON',
        input: ` ${JSON.stringify(privateJwk)}`,
        isPrivate: true,
      },
      {
        note: 'a PKCS#8 PEM',
        input: exportPem(ec.privateKey, 'pkcs8'),
        isPrivate: true,
      },
      {
        note: 'a SEC1 PEM',
        input: exportPem(ec.privateKey, 'sec1'),
        isPrivate: true,
      },
      {
        note: 'an SPKI PEM',
        input: exportPem(ec.publicKey, 'spki'),
        isPrivate: false,
      },
      { note: 'a private KeyObject', input: ec.privateKey, isPrivate: true },
      { note: 'a public KeyObject', input: ec.publicKey, isPrivate: false },
    ])('$note', async ({ input, isPrivate }) => {
      const key = importKey(input, { kid: 'kid' })
      expect(key).toBeInstanceOf(NodeAsymmetricKey)
      expect(key.isPrivate).toBe(isPrivate)
      expect(key.kid).toBe('kid')
      expect(key.algorithms).toEqual(['ES256'])
      expect(key.bareJwk).toEqual({
        kty: 'EC',
        crv: 'P-256',
        x: publicJwk.x,
        y: publicJwk.y,
      })
      if (isPrivate) {
        const jwt = await key.createJwt({ alg: 'ES256' }, claims())
        await expect(
          importKey(publicJwk).verifyJwt(jwt, VERIFY),
        ).resolves.toBeDefined()
      }
    })

    test.each([
      { note: 'a string that is neither JSON nor PEM', input: 'secret' },
      { note: 'JSON that is not an object', input: '"{}"' },
      { note: 'invalid JSON', input: '{"kty":' },
      {
        note: 'a PKCS#1 PEM',
        input: exportPem(
          generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey,
          'pkcs1',
        ),
      },
      {
        note: 'an invalid PEM',
        input: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----',
      },
      { note: 'an array', input: [] },
      { note: 'an unknown raw format', input: { format: 'raw', key: '' } },
      {
        note: 'a raw secret that is not bytes',
        input: { format: 'raw-secret', key: 'a'.repeat(32), alg: 'HS256' },
      },
      {
        note: 'a raw secret without an HMAC alg',
        input: { format: 'raw-secret', key: randomBytes(32), alg: 'ES256' },
      },
      {
        note: 'an oct JWK with a non-canonical "k"',
        input: { kty: 'oct', k: `${base64urlEncode(randomBytes(32))}=` },
      },
      {
        note: 'an object whose getter throws',
        input: {
          get kty(): string {
            throw new Error('getter')
          },
        },
      },
      {
        note: 'a raw secret whose getter throws',
        input: {
          format: 'raw-secret',
          alg: 'HS256',
          get key(): Uint8Array {
            throw new Error('getter')
          },
        },
      },
      {
        note: 'a proxy that throws',
        input: new Proxy(
          {},
          {
            get() {
              throw new RangeError('trap')
            },
          },
        ),
      },
      { note: 'a revoked proxy', input: revokedProxy() },
    ])('rejects $note with a JwkError', ({ input }) => {
      expect(() => importKey(input as never)).toThrow(JwkError)
    })

    it('requires every member of a raw format', () => {
      expect(() =>
        // @ts-expect-error a raw secret carries its algorithm
        importKey({ format: 'raw-secret', key: randomBytes(32) }),
      ).toThrow(JwkError)
      expect(() =>
        // @ts-expect-error an unknown raw format
        importKey({ format: 'raw-secert', key: randomBytes(32), alg: 'HS256' }),
      ).toThrow(JwkError)
    })

    test.each([
      { note: 'X25519', input: generateKeyPairSync('x25519').publicKey },
      { note: 'Ed448', input: generateKeyPairSync('ed448').privateKey },
      {
        note: 'a P-224 curve',
        input: generateKeyPairSync('ec', { namedCurve: 'P-224' }).publicKey,
      },
    ])('rejects a KeyObject of $note with JwkUnsupportedError', ({ input }) => {
      expect(() => importKey(input)).toThrow(JwkUnsupportedError)
    })

    test.for([
      {
        note: 'secp256k1',
        alg: 'ES256K',
        type: 'ec',
        options: { namedCurve: 'secp256k1' },
      },
      { note: 'ML-DSA-44', alg: 'ML-DSA-44', type: 'ml-dsa-44', options: {} },
    ] as const)(
      'rejects a KeyObject of $note where the runtime lacks its algorithm, before exporting it',
      ({ alg, type, options }, { skip }) => {
        if (!isSupported(alg)) skip()
        const generate = generateKeyPairSync as (
          type: string,
          options: object,
        ) => { privateKey: KeyObject }
        const { privateKey } = generate(type, options)
        expect(importKey(privateKey).algorithms).toEqual([alg])

        using exportKey = vi.spyOn(privateKey, 'export')
        vi.mocked(isSupportedAlgorithm).mockReturnValueOnce(false)
        expect(() => importKey(privateKey)).toThrow(JwkUnsupportedError)
        expect(exportKey).not.toHaveBeenCalled()
      },
    )
  })

  describe('options', () => {
    const jwk = generateKeyPairSync('rsa', {
      modulusLength: 2048,
    }).publicKey.export({ format: 'jwk' })

    it('binds the key to "alg"', () => {
      expect(importKey(jwk).algorithms).toHaveLength(6)
      const key = importKey(jwk, { alg: 'RS256' })
      expect(key.alg).toBe('RS256')
      expect(key.algorithms).toEqual(['RS256'])
      expect(importKey({ ...jwk, alg: 'RS256' }, { alg: 'RS256' }).alg).toBe(
        'RS256',
      )
    })

    test.each([
      { note: 'another "alg"', jwk: { ...jwk, alg: 'PS256' }, alg: 'RS256' },
      { note: 'another "kid"', jwk: { ...jwk, kid: 'a' }, kid: 'b' },
      { note: 'an "alg" of another key type', jwk, alg: 'ES256' },
    ] as const)('rejects $note', ({ jwk, ...options }) => {
      expect(() => importKey(jwk, options)).toThrow(JwkError)
    })
  })

  describe('HMAC secret length (RFC 7518 §3.2)', () => {
    const short = randomBytes(16)
    const inputs = [
      {
        note: 'an oct JWK',
        input: { kty: 'oct', k: base64urlEncode(short), alg: 'HS256' },
        options: {},
      },
      {
        note: 'an oct JWK bound by the options',
        input: { kty: 'oct', k: base64urlEncode(short) },
        options: { alg: 'HS256' },
      },
      {
        note: 'JWK JSON',
        input: JSON.stringify({ kty: 'oct', k: base64urlEncode(short) }),
        options: { alg: 'HS256' },
      },
      {
        note: 'a raw secret',
        input: { format: 'raw-secret', key: short, alg: 'HS256' },
        options: {},
      },
      {
        note: 'a secret KeyObject',
        input: createSecretKey(short),
        options: { alg: 'HS256' },
      },
    ] as const

    test.each(inputs)(
      'rejects $note shorter than the hash',
      ({ input, options }) => {
        expect(() => importKey(input, options)).toThrow(JwkError)
      },
    )

    test.each(inputs)(
      'accepts $note shorter than the hash with allowShortSecret',
      async ({ input, options }) => {
        const key = importKey(input, { ...options, allowShortSecret: true })
        expect(key).toBeInstanceOf(NodeSecretKey)
        expect(key.algorithms).toEqual(['HS256'])
        const jwt = await key.createJwt({ alg: 'HS256' }, claims())
        await expect(key.verifyJwt(jwt, VERIFY)).resolves.toBeDefined()
      },
    )

    it('rejects a short secret bound to no algorithm, even with allowShortSecret', () => {
      expect(() =>
        importKey(createSecretKey(short), { allowShortSecret: true }),
      ).toThrow(JwkError)
    })

    test.each([
      { alg: 'HS256', length: 32 },
      { alg: 'HS384', length: 48 },
      { alg: 'HS512', length: 64 },
    ] as const)('$alg takes a secret of $length bytes', ({ alg, length }) => {
      const key = randomBytes(length)
      expect(importKey({ format: 'raw-secret', key, alg }).algorithms).toEqual([
        alg,
      ])
      expect(() =>
        importKey({ format: 'raw-secret', key: key.subarray(1), alg }),
      ).toThrow(JwkError)
    })
  })

  describe('key pair consistency', () => {
    const generateJwk = (type: string, options: object) => {
      const generate = generateKeyPairSync as (
        type: string,
        options: object,
      ) => { privateKey: KeyObject }
      return generate(type, options).privateKey.export({ format: 'jwk' })
    }

    /** A private JWK with the given members of another key */
    const mismatched = (
      type: string,
      options: object,
      members: readonly string[],
    ) => {
      const matched = generateJwk(type, options)
      const other = generateJwk(type, options)
      const jwk = { ...matched }
      for (const name of members) jwk[name] = other[name]
      return { matched, mismatched: jwk }
    }

    /** As on a runtime where node:crypto checks private JWKs, or does not */
    const assumeNodeChecks = (checks: boolean): Disposable => {
      const probes = [
        vi.mocked(privateJwkImportChecksPublicKey),
        vi.mocked(akpImportChecksPublicKey),
      ]
      for (const probe of probes) probe.mockReturnValue(checks)
      return {
        [Symbol.dispose]: () => {
          for (const probe of probes) probe.mockReset()
        },
      }
    }

    const RSA = {
      alg: 'RS256',
      type: 'rsa',
      options: { modulusLength: 2048 },
    } as const

    test.for([
      {
        note: 'EC',
        alg: 'ES256',
        type: 'ec',
        options: { namedCurve: 'P-256' },
        members: ['x', 'y'],
      },
      {
        note: 'EC (secp256k1)',
        alg: 'ES256K',
        type: 'ec',
        options: { namedCurve: 'secp256k1' },
        members: ['x', 'y'],
      },
      {
        note: 'OKP',
        alg: 'Ed25519',
        type: 'ed25519',
        options: {},
        members: ['x'],
      },
      { note: 'RSA', ...RSA, members: ['n'] },
      {
        note: 'AKP',
        alg: 'ML-DSA-44',
        type: 'ml-dsa-44',
        options: {},
        members: ['pub'],
      },
    ] as const)('$note', ({ alg, type, options, members }, { skip }) => {
      if (!isSupported(alg)) skip()
      const { matched, mismatched: jwk } = mismatched(type, options, members)

      // Whether node:crypto checks it or not
      expect(() => importKey(jwk)).toThrow(JwkError)
      expect(importKey(matched).isPrivate).toBe(true)

      {
        using _ = assumeNodeChecks(false)
        expect(() => importKey(jwk)).toThrow(JwkError)
        expect(importKey(matched).isPrivate).toBe(true)
      }
    })

    // node:crypto never checks the private exponents of an RSA JWK, and
    // OpenSSL signs correctly as long as either "d" or the CRT members are
    test.each([
      { note: '"d" and "dp"', members: ['d', 'dp'] },
      { note: '"d", "dp" and "dq"', members: ['d', 'dp', 'dq'] },
      { note: '"d" and "qi"', members: ['d', 'qi'] },
    ])('RSA, with $note of another key', ({ members }) => {
      const { mismatched: jwk } = mismatched(RSA.type, RSA.options, members)
      for (const checks of [true, false]) {
        using _ = assumeNodeChecks(checks)
        expect(() => importKey(jwk)).toThrow(JwkError)
      }
    })

    it('checks a private KeyObject or PEM against its public key', () => {
      const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
      vi.mocked(sign).mockClear()
      importKey(privateKey)
      importKey(exportPem(privateKey, 'pkcs8'))
      expect(sign).toHaveBeenCalledTimes(2)
    })
  })
})

describe(importPublicJwk, () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  })
  const publicJwk = publicKey.export({ format: 'jwk' })

  it('binds an alg-less key to "alg"', () => {
    const key = importPublicJwk(publicJwk, { alg: 'ES256' })
    expect(key.alg).toBe('ES256')
    expect(importPublicJwk(publicJwk).alg).toBeUndefined()
  })

  test.each([
    { note: 'a private key', input: privateKey.export({ format: 'jwk' }) },
    { note: 'a null private member', input: { ...publicJwk, d: null } },
    {
      note: 'an HMAC secret',
      input: { kty: 'oct', k: base64urlEncode(randomBytes(32)) },
    },
    { note: 'a JWK as JSON', input: JSON.stringify(publicJwk) },
    { note: 'a KeyObject', input: publicKey },
  ])('rejects $note with a JwkError', ({ input }) => {
    expect(() => importPublicJwk(input)).toThrow(JwkError)
  })
})

describe('execution', () => {
  const input = new TextEncoder().encode('input')

  it('signs and verifies HS* synchronously', async () => {
    const key = await generateKey(['HS256'])
    const signature = primitives(key).signBytes('HS256', input)
    assert(signature instanceof Uint8Array)

    const verified = primitives(key).verifyBytes('HS256', input, signature)
    expect(verified).toBe(true)
    const tampered = Uint8Array.from(signature, (byte, i) => (i ? byte : ~byte))
    expect(primitives(key).verifyBytes('HS256', input, tampered)).toBe(false)
  })

  const modes = (fn: typeof sign | typeof verify, syncArity: number) => {
    const calls = vi.mocked(fn).mock.calls as unknown[][]
    return calls.map((args) => {
      expect([syncArity, syncArity + 1]).toContain(args.length)
      return args.length === syncArity ? 'sync' : 'pool'
    })
  }

  test.for([
    { note: 'ES256', alg: 'ES256', sign: 'sync', verify: 'pool' },
    { note: 'ES384', alg: 'ES384', sign: 'pool', verify: 'pool' },
    { note: 'ES512', alg: 'ES512', sign: 'pool', verify: 'pool' },
    { note: 'ES256K', alg: 'ES256K', sign: 'pool', verify: 'pool' },
    { note: 'Ed25519', alg: 'Ed25519', sign: 'sync', verify: 'pool' },
    {
      note: 'RS256, 2048 bits',
      alg: 'RS256',
      bits: 2048,
      sign: 'pool',
      verify: 'sync',
    },
    {
      note: 'PS256, 2048 bits',
      alg: 'PS256',
      bits: 2048,
      sign: 'pool',
      verify: 'sync',
    },
    {
      note: 'RS256, 3072 bits',
      alg: 'RS256',
      bits: 3072,
      sign: 'pool',
      verify: 'pool',
    },
    {
      note: 'PS512, 4096 bits',
      alg: 'PS512',
      bits: 4096,
      sign: 'pool',
      verify: 'pool',
    },
    { note: 'ML-DSA-44', alg: 'ML-DSA-44', sign: 'pool', verify: 'pool' },
  ] as const)(
    '$note signs on the $sign and verifies on the $verify',
    async (row, { skip }) => {
      if (!isSupported(row.alg)) skip()
      const key =
        row.bits !== undefined
          ? importKey(await generateRsaKey(row.bits))
          : await generateKey([row.alg])

      vi.mocked(sign).mockClear()
      vi.mocked(verify).mockClear()
      const jwt = await key.createJwt({ alg: row.alg }, claims())
      await key.verifyJwt(jwt, VERIFY)

      expect(modes(sign, 3)).toEqual([row.sign])
      expect(modes(verify, 4)).toEqual([row.verify])
    },
  )

  test.for(getSupportedAlgorithms())(
    '%s verifies with the public key',
    async (alg) => {
      const key = await generateKey([alg])
      const jwt = await key.createJwt({ alg }, claims())
      vi.mocked(verify).mockClear()
      await key.verifyJwt(jwt, VERIFY)
      for (const [, , options] of vi.mocked(verify).mock.calls) {
        const { key: keyObject } = options as { key: KeyObject }
        expect(keyObject.type).toBe('public')
      }
    },
  )
})

describe(digest, () => {
  it('returns synchronously', () => {
    const bytes = digest('sha256', new TextEncoder().encode('abc'))
    assert(bytes instanceof Uint8Array)
    expect(Buffer.from(bytes).toString('hex')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })

  it('throws a JwkError for another hash', () => {
    expect(() => digest('md5' as never, new Uint8Array(1))).toThrow(JwkError)
  })
})
