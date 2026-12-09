import { generateKeyPairSync, sign } from 'node:crypto'
import { assert, describe, expect, it, test } from 'vitest'
import { JwkError, base64urlDecode, base64urlEncode } from '@atproto/jwk'
import { importKey } from './import-key.js'
import { createSecp256k1PublicKey, decodeHex, toLowS } from './secp256k1.js'

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n
const HALF_N = N >> 1n

const VERIFY = { typ: null, audience: null } as const
const claims = () => ({ exp: Math.floor(Date.now() / 1e3) + 60 })

const toBytes = (value: bigint) =>
  Buffer.from(value.toString(16).padStart(64, '0'), 'hex')
const toBigInt = (bytes: Uint8Array) =>
  BigInt(`0x${Buffer.from(bytes).toString('hex')}`)
const signature = (r: bigint, s: bigint) =>
  new Uint8Array(Buffer.concat([toBytes(r), toBytes(s)]))
const signatureOf = (jwt: string) =>
  base64urlDecode(jwt.slice(jwt.lastIndexOf('.') + 1))!
const withSignature = (jwt: string, bytes: Uint8Array) =>
  `${jwt.slice(0, jwt.lastIndexOf('.'))}.${base64urlEncode(bytes)}`

const { privateKey, publicKey } = generateKeyPairSync('ec', {
  namedCurve: 'secp256k1',
})
const jwk = privateKey.export({ format: 'jwk' }) as Record<string, string>
const x = Buffer.from(jwk.x, 'base64url')
const y = Buffer.from(jwk.y, 'base64url')
const d = Buffer.from(jwk.d, 'base64url')
const uncompressed = Buffer.concat([Buffer.from([0x04]), x, y])
const compressed = Buffer.concat([Buffer.from([0x02 | (y[31] & 1)]), x])
const withPrefix = (point: Uint8Array, prefix: number) =>
  Buffer.concat([Buffer.from([prefix]), point.subarray(1)])

describe(createSecp256k1PublicKey, () => {
  test.each([
    { note: 'a compressed point', point: compressed },
    { note: 'an uncompressed point', point: uncompressed },
    { note: 'a compressed point in hex', point: compressed.toString('hex') },
    {
      note: 'an uncompressed point in upper-case hex',
      point: uncompressed.toString('hex').toUpperCase(),
    },
  ])('$note', ({ point }) => {
    const key = createSecp256k1PublicKey(point)
    expect(key.type).toBe('public')
    expect(key.export({ format: 'jwk' })).toEqual({
      kty: 'EC',
      crv: 'secp256k1',
      x: jwk.x,
      y: jwk.y,
    })
  })

  const offCurve = Buffer.from(uncompressed)
  offCurve[64] ^= 1

  test.each([
    { note: 'a hybrid point (0x06)', point: withPrefix(uncompressed, 0x06) },
    { note: 'a hybrid point (0x07)', point: withPrefix(uncompressed, 0x07) },
    { note: 'a 33-byte point with 0x04', point: withPrefix(compressed, 0x04) },
    {
      note: 'a 65-byte point with 0x02',
      point: withPrefix(uncompressed, 0x02),
    },
    { note: 'a point with 0x05', point: withPrefix(compressed, 0x05) },
    { note: 'no point', point: new Uint8Array(0) },
    { note: 'x alone', point: x },
    {
      note: 'a trailing byte',
      point: Buffer.concat([compressed, Buffer.from([0])]),
    },
    { note: 'an off-curve point', point: offCurve },
    {
      note: 'x = p',
      point: Buffer.concat([
        Buffer.from([0x02]),
        toBytes(
          0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn,
        ),
      ]),
    },
    { note: 'hex with "0x"', point: `0x${compressed.toString('hex')}` },
    { note: 'odd-length hex', point: compressed.toString('hex').slice(1) },
    { note: 'hex and a space', point: `${compressed.toString('hex')} ` },
    {
      note: 'hex with other characters',
      point: `${compressed.toString('hex').slice(0, -2)}zz`,
    },
    { note: 'a number', point: 2 },
    { note: 'null', point: null },
  ])('rejects $note with a JwkError', ({ point }) => {
    expect(() => createSecp256k1PublicKey(point as never)).toThrow(JwkError)
  })
})

describe('importKey secp256k1-private', () => {
  test.each([
    { note: 'bytes', key: d },
    { note: 'hex', key: d.toString('hex') },
  ])('$note', async ({ key: scalar }) => {
    const key = importKey(
      { format: 'secp256k1-private', key: scalar },
      { kid: 'kid' },
    )
    expect(key.isPrivate).toBe(true)
    expect(key.alg).toBe('ES256K')
    expect(key.kid).toBe('kid')
    expect(key.privateJwk).toMatchObject({ d: jwk.d })
    expect(key.bareJwk).toEqual({
      kty: 'EC',
      crv: 'secp256k1',
      x: jwk.x,
      y: jwk.y,
    })

    const jwt = await key.createJwt({ alg: 'ES256K' }, claims())
    await expect(
      importKey(publicKey, { alg: 'ES256K' }).verifyJwt(jwt, VERIFY),
    ).resolves.toBeDefined()
  })

  test.each([
    { note: 'd = 1', d: 1n },
    { note: 'd = n - 1', d: N - 1n },
  ])('accepts $note', ({ d }) => {
    expect(
      importKey({ format: 'secp256k1-private', key: toBytes(d) }).isPrivate,
    ).toBe(true)
  })

  test.each([
    { note: 'd = 0', key: toBytes(0n) },
    { note: 'd = n', key: toBytes(N) },
    { note: 'd = n + 1', key: toBytes(N + 1n) },
    { note: 'd = 2^256 - 1', key: new Uint8Array(32).fill(0xff) },
    { note: '31 bytes', key: d.subarray(1) },
    { note: '33 bytes', key: Buffer.concat([Buffer.from([0]), d]) },
    {
      note: 'hex with other characters',
      key: `${d.toString('hex').slice(0, -1)}g`,
    },
    { note: 'odd-length hex', key: d.toString('hex').slice(1) },
  ])('rejects $note with a JwkError', ({ key }) => {
    expect(() => importKey({ format: 'secp256k1-private', key })).toThrow(
      JwkError,
    )
  })

  it('rejects an "alg" option other than ES256K', () => {
    expect(() =>
      importKey({ format: 'secp256k1-private', key: d }, { alg: 'ES256' }),
    ).toThrow(JwkError)
  })
})

describe('importKey secp256k1-public', () => {
  test.each([
    { note: 'compressed', key: compressed },
    { note: 'uncompressed hex', key: uncompressed.toString('hex') },
  ])('$note', async ({ key: point }) => {
    const key = importKey({ format: 'secp256k1-public', key: point })
    expect(key.isPrivate).toBe(false)
    expect(key.algorithms).toEqual(['ES256K'])

    const jwt = await importKey(privateKey).createJwt(
      { alg: 'ES256K' },
      claims(),
    )
    await expect(key.verifyJwt(jwt, VERIFY)).resolves.toBeDefined()
  })

  it('rejects a hybrid point', () => {
    expect(() =>
      importKey({
        format: 'secp256k1-public',
        key: withPrefix(uncompressed, 0x06 | (y[31] & 1)),
      }),
    ).toThrow(JwkError)
  })
})

describe('low-S signatures', () => {
  const key = importKey(privateKey)
  const verifier = importKey({ format: 'secp256k1-public', key: compressed })

  it('signs low-S, and verifies high-S too', async () => {
    for (let i = 0; i < 16; i++) {
      const jwt = await key.createJwt({ alg: 'ES256K' }, claims())
      const sig = signatureOf(jwt)
      const s = toBigInt(sig.subarray(32))
      expect(s <= HALF_N).toBe(true)

      const highS = signature(toBigInt(sig.subarray(0, 32)), N - s)
      await expect(
        verifier.verifyJwt(withSignature(jwt, highS), VERIFY),
      ).resolves.toBeDefined()
    }
  })

  it('verifies a high-S signature made by node:crypto', async () => {
    const jwt = await key.createJwt({ alg: 'ES256K' }, claims())
    const input = Buffer.from(jwt.slice(0, jwt.lastIndexOf('.')))
    let sig: Uint8Array
    do {
      sig = sign('sha256', input, {
        key: privateKey,
        dsaEncoding: 'ieee-p1363',
      })
    } while (toBigInt(sig.subarray(32)) <= HALF_N)

    await expect(
      verifier.verifyJwt(withSignature(jwt, sig), VERIFY),
    ).resolves.toBeDefined()
  })
})

describe(toLowS, () => {
  test.each([
    { note: 'r = 0', r: 0n, s: 1n },
    { note: 's = 0', r: 1n, s: 0n },
    { note: 'r = n', r: N, s: 1n },
    { note: 's = n', r: 1n, s: N },
    { note: 'r, s = 2^256 - 1', r: 2n ** 256n - 1n, s: 2n ** 256n - 1n },
  ])('rejects $note', ({ r, s }) => {
    expect(toLowS(signature(r, s))).toBeNull()
  })

  it('rejects a signature that is not 64 bytes', () => {
    expect(toLowS(signature(1n, 1n).subarray(1))).toBeNull()
  })

  it('keeps a low-S signature', () => {
    for (const s of [1n, HALF_N]) {
      const sig = signature(1n, s)
      expect(toLowS(sig)).toBe(sig)
    }
  })

  it('replaces a high S with n - S', () => {
    for (const s of [HALF_N + 1n, N - 1n]) {
      const lowS = toLowS(signature(42n, s))
      assert(lowS !== null)
      expect(lowS).toEqual(signature(42n, N - s))
    }
  })
})

describe(decodeHex, () => {
  test.each(['', '00', 'ff', 'FF', 'aB01'])('decodes %j', (value) => {
    expect(decodeHex(value)).toEqual(new Uint8Array(Buffer.from(value, 'hex')))
  })

  test.each(['0', 'zz', '0x00', '00 ', ' 00', '0g', '00\n'])(
    'rejects %j',
    (value) => {
      expect(decodeHex(value)).toBeNull()
    },
  )
})
