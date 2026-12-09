import { assert, describe, expect, it } from 'vitest'
import {
  WebcryptoKeyPairKey,
  getSupportedAlgorithms,
} from '@atproto/jwk-webcrypto'
import { BrowserRuntimeImplementation } from './browser-runtime-implementation.js'

describe(BrowserRuntimeImplementation, () => {
  const runtime = new BrowserRuntimeImplementation()

  it("reports the runtime's WebCrypto algorithms", () => {
    expect(runtime.getSupportedAlgorithms()).toBe(getSupportedAlgorithms())
  })

  describe('createKey', () => {
    it('creates a key for the first candidate', async () => {
      const key = await runtime.createKey(['ES384', 'ES256'])
      expect(key.algorithms).toEqual(['ES384'])
    })

    it('creates a key pair whose private key cannot be exported', async () => {
      const key = await runtime.createKey(['ES256'])

      assert(key instanceof WebcryptoKeyPairKey)
      expect(key.cryptoKeyPair.privateKey.extractable).toBe(false)
      expect(key.privateJwk).toBeUndefined()
    })

    it('gives each key its own kid', async () => {
      const [a, b] = await Promise.all([
        runtime.createKey(['ES256']),
        runtime.createKey(['ES256']),
      ])

      expect(a.kid).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      )
      expect(b.kid).not.toBe(a.kid)
    })
  })
})
