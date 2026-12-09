import { afterEach, describe, expect, it, test, vi } from 'vitest'
import { JWS_ALGORITHMS, type JwsAlgorithm } from '@atproto/jwk'
import { PONYFILL_ALGORITHMS, detectSupportedAlgorithms } from './supports.js'

type Supports = (
  operation: string,
  algorithm: Record<string, unknown>,
) => unknown

afterEach(() => {
  vi.unstubAllGlobals()
})

/**
 * Replaces the global SubtleCrypto class with one whose static `supports()`
 * is `supports` (or which has none).
 */
function stubSubtleCrypto(supports?: Supports): object {
  class SubtleCryptoStub {}
  if (supports) {
    Object.defineProperty(SubtleCryptoStub, 'supports', { value: supports })
  }
  vi.stubGlobal('SubtleCrypto', SubtleCryptoStub)
  return SubtleCryptoStub
}

// Every algorithm WebCrypto defines: all but ES256K
const WEBCRYPTO = JWS_ALGORITHMS.filter((alg) => alg !== 'ES256K')

describe(detectSupportedAlgorithms, () => {
  it('reports what SubtleCrypto.supports() supports', () => {
    const supports = vi.fn<Supports>(() => true)
    stubSubtleCrypto(supports)
    expect(detectSupportedAlgorithms()).toEqual(WEBCRYPTO)
    expect(supports).toHaveBeenCalled()
  })

  test.each([
    {
      note: 'algorithms it does not support',
      supports: ((_op, { name }) =>
        !String(name).startsWith('ML-DSA')) as Supports,
      expected: PONYFILL_ALGORITHMS,
    },
    {
      note: 'curves it cannot generate keys for',
      supports: ((op, { namedCurve }) =>
        op !== 'generateKey' || namedCurve !== 'P-521') as Supports,
      expected: WEBCRYPTO.filter((alg) => alg !== 'ES512'),
    },
    {
      note: 'algorithms it cannot verify with',
      supports: ((op, { name }) =>
        op !== 'verify' || name !== 'RSA-PSS') as Supports,
      expected: WEBCRYPTO.filter((alg) => !alg.startsWith('PS')),
    },
    {
      note: 'keys it cannot import',
      supports: ((op, { name }) =>
        op !== 'importKey' || name !== 'Ed25519') as Supports,
      expected: WEBCRYPTO.filter((alg) => alg !== 'Ed25519' && alg !== 'EdDSA'),
    },
    {
      note: 'algorithms for which it throws',
      supports: ((_op, { name }) => {
        if (name === 'HMAC') throw new TypeError('Unrecognized algorithm')
        return true
      }) as Supports,
      expected: WEBCRYPTO.filter((alg) => !alg.startsWith('HS')),
    },
    {
      note: 'algorithms for which it returns a non-boolean',
      supports: ((_op, { name }) => (name === 'ECDSA' ? 1 : true)) as Supports,
      expected: WEBCRYPTO.filter((alg) => !alg.startsWith('ES')),
    },
  ])('leaves out $note', ({ supports, expected }) => {
    stubSubtleCrypto(supports)
    expect(detectSupportedAlgorithms()).toEqual(expected)
  })

  it('calls supports() bound to SubtleCrypto', () => {
    const SubtleCryptoStub = stubSubtleCrypto(function (this: unknown) {
      // As Node 24.7-24.22 and 26.0-26.11 do
      if (this !== SubtleCryptoStub) throw new TypeError('Illegal invocation')
      return true
    })
    expect(detectSupportedAlgorithms()).toEqual(WEBCRYPTO)
  })

  it('makes the queries of each algorithm', () => {
    const supports = vi.fn<Supports>(() => true)
    stubSubtleCrypto(supports)
    detectSupportedAlgorithms()

    const calls = supports.mock.calls
    expect(calls).toContainEqual(['sign', { name: 'ECDSA', hash: 'SHA-256' }])
    expect(calls).toContainEqual(['verify', { name: 'ECDSA', hash: 'SHA-256' }])
    expect(calls).toContainEqual([
      'importKey',
      { name: 'ECDSA', namedCurve: 'P-256' },
    ])
    expect(calls).toContainEqual([
      'generateKey',
      { name: 'ECDSA', namedCurve: 'P-521' },
    ])
    expect(calls).toContainEqual(['sign', { name: 'RSA-PSS', saltLength: 48 }])
    expect(calls).toContainEqual([
      'generateKey',
      {
        name: 'RSASSA-PKCS1-v1_5',
        hash: 'SHA-512',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
      },
    ])
    expect(calls).toContainEqual([
      'generateKey',
      { name: 'HMAC', hash: 'SHA-384', length: 384 },
    ])
    expect(calls).toContainEqual(['sign', { name: 'ML-DSA-65' }])
  })

  it('never asks about Ed448, SHA-3 or secp256k1', () => {
    const supports = vi.fn<Supports>(() => true)
    stubSubtleCrypto(supports)
    detectSupportedAlgorithms()

    for (const [, algorithm] of supports.mock.calls) {
      expect(algorithm.name).not.toMatch(/Ed448|X448|X25519|SHA3|SHAKE/)
      expect(algorithm.hash ?? 'SHA-256').toMatch(/^SHA-(256|384|512)$/)
      expect(algorithm.namedCurve ?? 'P-256').toMatch(/^P-(256|384|521)$/)
      // ML-DSA signs with the empty context only (RFC 9964 §5)
      expect(algorithm).not.toHaveProperty('context')
    }
  })

  test.each([
    { note: 'without supports()', SubtleCrypto: stubSubtleCrypto },
    {
      note: 'without SubtleCrypto',
      SubtleCrypto: () => vi.stubGlobal('SubtleCrypto', undefined),
    },
  ])('uses the static ponyfill $note', ({ SubtleCrypto }) => {
    SubtleCrypto()
    expect(detectSupportedAlgorithms()).toBe(PONYFILL_ALGORITHMS)
  })

  test.each([
    { note: 'crypto.subtle', crypto: {} },
    { note: 'crypto', crypto: undefined },
  ])('supports nothing without $note', ({ crypto }) => {
    const supports = vi.fn<Supports>(() => true)
    stubSubtleCrypto(supports)
    vi.stubGlobal('crypto', crypto)
    expect(detectSupportedAlgorithms()).toEqual([])
    expect(supports).not.toHaveBeenCalled()
  })
})

describe('PONYFILL_ALGORITHMS', () => {
  it('lists what every WebCrypto runtime supports, in registry order', () => {
    expect(PONYFILL_ALGORITHMS).toEqual([
      'HS256',
      'HS384',
      'HS512',
      'RS256',
      'RS384',
      'RS512',
      'PS256',
      'PS384',
      'PS512',
      'ES256',
      'ES384',
      'ES512',
      'Ed25519',
      'EdDSA',
    ] satisfies JwsAlgorithm[])
    expect(PONYFILL_ALGORITHMS).toEqual(
      JWS_ALGORITHMS.filter((alg) => PONYFILL_ALGORITHMS.includes(alg)),
    )
  })
})

describe('getSupportedAlgorithms', () => {
  it('reads the runtime on first use only', async () => {
    const supports = vi.fn<Supports>(() => true)
    stubSubtleCrypto(supports)

    vi.resetModules()
    const { getSupportedAlgorithms } = await import('./supports.js')
    expect(supports).not.toHaveBeenCalled()

    const algorithms = getSupportedAlgorithms()
    expect(algorithms).toEqual(WEBCRYPTO)
    expect(Object.isFrozen(algorithms)).toBe(true)

    const { length } = supports.mock.calls
    expect(getSupportedAlgorithms()).toBe(algorithms)
    expect(supports).toHaveBeenCalledTimes(length)
  })
})
