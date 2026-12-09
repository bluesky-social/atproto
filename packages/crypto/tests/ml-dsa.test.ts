import * as uint8arrays from 'uint8arrays'
import { describe, expect, it, test } from 'vitest'
import {
  ML_DSA_44_JWT_ALG,
  ML_DSA_65_JWT_ALG,
  ML_DSA_87_JWT_ALG,
  type MlDsaJwtAlg,
  MlDsaKeypair,
  formatDidKey,
  mlDsaPlugins,
  p256Plugin,
  parseDidKey,
  secp256k1Plugin,
  verifySignature,
} from '../src/index.js'
import fixtures from './ml-dsa-fixtures.json' with { type: 'json' }

const fromHex = (hex: string) => uint8arrays.fromString(hex, 'hex')

const toDidKey = (bytes: Uint8Array) =>
  `did:key:z${uint8arrays.toString(bytes, 'base58btc')}`

const plugins = [p256Plugin, secp256k1Plugin, ...mlDsaPlugins]

const sets = [
  {
    jwtAlg: ML_DSA_44_JWT_ALG,
    prefix: Uint8Array.of(0x90, 0x24),
    keyLength: 1312,
  },
  {
    jwtAlg: ML_DSA_65_JWT_ALG,
    prefix: Uint8Array.of(0x91, 0x24),
    keyLength: 1952,
  },
  {
    jwtAlg: ML_DSA_87_JWT_ALG,
    prefix: Uint8Array.of(0x92, 0x24),
    keyLength: 2592,
  },
] as const

const invalidSignatures = fixtures.vectors.flatMap((vector) =>
  vector.invalidSignatures.flatMap((invalid) =>
    [false, true].map((allowMalleableSig) => ({
      ...invalid,
      algorithm: vector.algorithm,
      publicKeyDid: vector.publicKeyDid,
      message: vector.message,
      allowMalleableSig,
    })),
  ),
)

describe('ML-DSA known-answer vectors', () => {
  test.each(fixtures.vectors)('$algorithm', async (vector) => {
    const jwtAlg = vector.algorithm as MlDsaJwtAlg
    const seed = fromHex(vector.seed)

    const keypair = await MlDsaKeypair.import(jwtAlg, seed, {
      exportable: true,
    })
    // the keypair keeps its own copy of the seed
    seed.fill(0)
    expect(keypair.did()).toBe(vector.publicKeyDid)
    expect(await keypair.export()).toEqual(fromHex(vector.seed))
    expect(parseDidKey(vector.publicKeyDid, { plugins })).toEqual({
      jwtAlg,
      keyBytes: keypair.publicKeyBytes(),
    })

    const sig = fromHex(vector.signature)
    expect(
      await verifySignature(vector.publicKeyDid, fromHex(vector.message), sig, {
        plugins,
      }),
    ).toBe(true)
  })

  test.each(invalidSignatures)(
    '$algorithm: $description (allowMalleableSig: $allowMalleableSig)',
    async ({ publicKeyDid, message, signature, allowMalleableSig }) => {
      expect(
        await verifySignature(
          publicKeyDid,
          fromHex(message),
          fromHex(signature),
          { allowMalleableSig, plugins },
        ),
      ).toBe(false)
    },
  )
})

describe.each(sets)('$jwtAlg', ({ jwtAlg, prefix, keyLength }) => {
  it('signs data that verifies against its did:key', async () => {
    const keypair = await MlDsaKeypair.create(jwtAlg)
    const data = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])
    const sig = await keypair.sign(data)
    expect(await verifySignature(keypair.did(), data, sig, { plugins })).toBe(
      true,
    )
  })

  it('rejects public keys of the wrong length', () => {
    for (const length of [keyLength - 1, keyLength + 1]) {
      const keyBytes = new Uint8Array(length)
      expect(() => formatDidKey(jwtAlg, keyBytes, { plugins })).toThrow(
        `Expected ${keyLength} byte ${jwtAlg} pubkey`,
      )
      expect(() =>
        parseDidKey(toDidKey(uint8arrays.concat([prefix, keyBytes])), {
          plugins,
        }),
      ).toThrow(`Expected ${keyLength} byte ${jwtAlg} pubkey`)
    }
  })

  it('rejects a non-minimal multicodec varint', () => {
    // the same code, padded with a redundant continuation byte
    const padded = Uint8Array.of(prefix[0], prefix[1] | 0x80, 0x00)
    const did = toDidKey(
      uint8arrays.concat([padded, new Uint8Array(keyLength)]),
    )
    expect(() => parseDidKey(did, { plugins })).toThrow('Unsupported key type')
  })
})
