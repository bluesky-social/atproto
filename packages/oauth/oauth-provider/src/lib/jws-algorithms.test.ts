import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type * as JwkModule from '@atproto/jwk'
import type { JwsKeyPurpose } from '@atproto/jwk'
import { getSupportedAlgorithms } from '@atproto/jwk-node'

// Lets a test sort with another purpose's table than the one asked for
const purposeOverride = vi.hoisted(() => ({
  value: undefined as JwsKeyPurpose | undefined,
}))

vi.mock('@atproto/jwk', async (importOriginal) => {
  const actual = await importOriginal<typeof JwkModule>()
  return {
    ...actual,
    sortJwsAlgorithms: ((algs, purpose, selection) =>
      actual.sortJwsAlgorithms(
        algs,
        purposeOverride.value ?? purpose,
        selection,
      )) satisfies typeof actual.sortJwsAlgorithms,
  }
})

// A fresh module for each call: getVerifyAlgorithms() is memoised
async function loadGetVerifyAlgorithms() {
  vi.resetModules()
  const module = await import('./jws-algorithms.js')
  return module.getVerifyAlgorithms
}

const hasMlDsa = getSupportedAlgorithms().includes('ML-DSA-44')

describe('getVerifyAlgorithms', () => {
  it('lists every asymmetric algorithm of the platform, short ones first', async () => {
    const getVerifyAlgorithms = await loadGetVerifyAlgorithms()

    const expected = [
      'ES256',
      'Ed25519',
      'EdDSA',
      'ES384',
      'ES512',
      'ES256K',
      'PS256',
      'PS384',
      'PS512',
      'RS256',
      'RS384',
      'RS512',
      'ML-DSA-44',
      'ML-DSA-65',
      'ML-DSA-87',
    ].filter((alg) => getSupportedAlgorithms().some((a) => a === alg))

    expect(getVerifyAlgorithms()).toEqual(expected)
    expect(getVerifyAlgorithms()[0]).toBe('ES256')
    expect(getVerifyAlgorithms()).not.toContain('none')
    for (const alg of ['HS256', 'HS384', 'HS512']) {
      expect(getVerifyAlgorithms()).not.toContain(alg)
    }
  })

  it('is memoised and frozen', async () => {
    const getVerifyAlgorithms = await loadGetVerifyAlgorithms()

    expect(getVerifyAlgorithms()).toBe(getVerifyAlgorithms())
    expect(Object.isFrozen(getVerifyAlgorithms())).toBe(true)
  })

  it.skipIf(!hasMlDsa)(
    'keeps ML-DSA last under a purpose table that puts it first',
    async () => {
      purposeOverride.value = 'long-term'
      onTestFinished(() => {
        purposeOverride.value = undefined
      })

      const getVerifyAlgorithms = await loadGetVerifyAlgorithms()
      const algs = getVerifyAlgorithms()

      // The stubbed table does put ML-DSA first...
      const { sortJwsAlgorithms } = await import('@atproto/jwk')
      expect(sortJwsAlgorithms(algs, 'session')[0]).toBe('ML-DSA-44')

      // ...but not ahead of the short algorithms
      expect(algs[0]).toBe('ES256')
      expect(algs.slice(-3)).toEqual(['ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'])
    },
  )
})
