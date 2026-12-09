import {
  type KeyObject,
  createPrivateKey,
  generateKeyPairSync,
} from 'node:crypto'
import { setImmediate } from 'node:timers/promises'
import { describe, expect, it, vi } from 'vitest'
import { EXPECTED_ALGORITHMS } from '../tests/_expected-algorithms.js'
import {
  akpImportChecksPublicKey,
  getSupportedAlgorithms,
  privateJwkImportChecksPublicKey,
} from './capability.js'

type AnyFunction = (...args: unknown[]) => unknown

describe(getSupportedAlgorithms, () => {
  // @NOTE Must run first: the probes run once per module instance
  it('probes without emitting a process warning', async () => {
    const warnings: Error[] = []
    const onWarning = (warning: Error) => warnings.push(warning)
    process.on('warning', onWarning)
    try {
      getSupportedAlgorithms()
      // Process warnings are emitted on the next tick
      await setImmediate()
    } finally {
      process.off('warning', onWarning)
    }
    expect(warnings).toEqual([])
  })

  it('reports the algorithms of the running Node, in registry order', () => {
    expect(getSupportedAlgorithms()).toEqual(EXPECTED_ALGORITHMS)
  })

  it('is memoised and frozen', () => {
    expect(getSupportedAlgorithms()).toBe(getSupportedAlgorithms())
    expect(Object.isFrozen(getSupportedAlgorithms())).toBe(true)
  })

  it('probes each EC curve, Ed25519 and ML-DSA level once', async () => {
    using runtime = await importWithoutEd25519()
    const algorithms = runtime.getSupportedAlgorithms()
    expect(runtime.generated).toEqual([
      'ec prime256v1',
      'ec secp384r1',
      'ec secp521r1',
      'ec secp256k1',
      'ed25519',
      'ml-dsa-44',
      'ml-dsa-65',
      'ml-dsa-87',
    ])
    expect(algorithms).toEqual(
      EXPECTED_ALGORITHMS.filter((alg) => alg !== 'Ed25519' && alg !== 'EdDSA'),
    )
  })

  it('lets generateKey fall back past an algorithm whose probe fails', async () => {
    using runtime = await importWithoutEd25519()
    const key = await runtime.generateKey(['Ed25519', 'EdDSA', 'ES256'])
    expect(key.algorithms).toEqual(['ES256'])
  })
})

/**
 * Fresh instances of capability.js and generate-key.js on a node:crypto that
 * lacks Ed25519, as under a FIPS provider. `generated` lists each key type
 * (and curve) generated synchronously.
 */
async function importWithoutEd25519() {
  const generated: string[] = []
  vi.doMock('node:crypto', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>()
    const generateKeyPairSync = actual.generateKeyPairSync as AnyFunction
    const generateKeyPair = actual.generateKeyPair as AnyFunction
    const unsupported = (type: unknown) => {
      if (type === 'ed25519') throw new Error('Unsupported key type')
    }
    return {
      ...actual,
      generateKeyPairSync: (type: string, options: { namedCurve?: string }) => {
        generated.push(`${type} ${options.namedCurve ?? ''}`.trim())
        unsupported(type)
        return generateKeyPairSync(type, options)
      },
      generateKeyPair: (type: string, ...args: unknown[]) => {
        unsupported(type)
        return generateKeyPair(type, ...args)
      },
    }
  })
  vi.resetModules()
  const { getSupportedAlgorithms } = await import('./capability.js')
  const { generateKey } = await import('./generate-key.js')
  return {
    getSupportedAlgorithms,
    generateKey,
    generated,
    [Symbol.dispose]: () => {
      vi.doUnmock('node:crypto')
      vi.resetModules()
    },
  }
}

/** Whether node:crypto rejects a private JWK whose public members are another key's */
function rejectsMismatchedJwk(
  type: string,
  options: object,
  publicMembers: readonly string[],
): boolean {
  const generate = generateKeyPairSync as (
    type: string,
    options: object,
  ) => { privateKey: KeyObject }
  const a = generate(type, options).privateKey.export({ format: 'jwk' })
  const b = generate(type, options).privateKey.export({ format: 'jwk' })
  const jwk = { ...a }
  for (const name of publicMembers) jwk[name] = b[name]
  try {
    createPrivateKey({ key: jwk, format: 'jwk' })
    return false
  } catch {
    return true
  }
}

describe(privateJwkImportChecksPublicKey, () => {
  it('tells whether node:crypto checks private EC and OKP JWKs', () => {
    const checked = privateJwkImportChecksPublicKey()
    expect(
      rejectsMismatchedJwk('ec', { namedCurve: 'P-256' }, ['x', 'y']),
    ).toBe(checked)
    expect(rejectsMismatchedJwk('ed25519', {}, ['x'])).toBe(checked)
  })
})

describe(akpImportChecksPublicKey, () => {
  it('tells whether node:crypto checks private AKP JWKs', () => {
    const checked = akpImportChecksPublicKey()
    if (getSupportedAlgorithms().includes('ML-DSA-44')) {
      expect(rejectsMismatchedJwk('ml-dsa-44', {}, ['pub'])).toBe(checked)
    } else {
      expect(checked).toBe(false)
    }
  })
})
