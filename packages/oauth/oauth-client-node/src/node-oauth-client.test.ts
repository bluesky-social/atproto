import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type * as jwkNode from '@atproto/jwk-node'
import { generateKey, getSupportedAlgorithms } from '@atproto/jwk-node'
import {
  DpopKeyUnsatisfiableError,
  requestLocalLock,
} from '@atproto/oauth-client'
import { NodeOAuthClient } from './node-oauth-client.js'

vi.mock('@atproto/jwk-node', async (importOriginal) => {
  const actual = await importOriginal<typeof jwkNode>()
  return {
    ...actual,
    generateKey: vi.fn(actual.generateKey),
    getSupportedAlgorithms: vi.fn(actual.getSupportedAlgorithms),
  }
})

function createClient() {
  const store = {
    get: async () => undefined,
    set: async () => {},
    del: async () => {},
  }
  return new NodeOAuthClient({
    clientMetadata: {
      client_id: 'https://client.example/client-metadata.json',
      redirect_uris: ['https://client.example/callback'],
      scope: 'atproto',
      token_endpoint_auth_method: 'none',
    },
    stateStore: store,
    sessionStore: store,
    requestLock: requestLocalLock,
  })
}

describe(NodeOAuthClient, () => {
  describe('DPoP keys', () => {
    it('are generated with @atproto/jwk-node, ES256 first', async () => {
      vi.mocked(generateKey).mockClear()
      const client = createClient()

      const key = await client.runtime.generateKey(
        ['ES256K', 'ES256'],
        client.dpopAlgorithms,
      )

      expect(generateKey).toHaveBeenCalledExactlyOnceWith(['ES256', 'ES256K'])
      expect(key.algorithms).toEqual(['ES256'])
      expect(key.privateJwk).toMatchObject({ kty: 'EC', alg: 'ES256' })
    })

    it('use only the algorithms this runtime supports', async () => {
      vi.mocked(generateKey).mockClear()
      vi.mocked(getSupportedAlgorithms).mockReturnValue(['ES256K'])
      onTestFinished(() => {
        vi.mocked(getSupportedAlgorithms).mockReset()
      })
      const client = createClient()

      const key = await client.runtime.generateKey(
        ['ES256', 'ES256K'],
        client.dpopAlgorithms,
      )
      expect(generateKey).toHaveBeenCalledExactlyOnceWith(['ES256K'])
      expect(key.algorithms).toEqual(['ES256K'])

      vi.mocked(generateKey).mockClear()
      await expect(
        client.runtime.generateKey(['ES256'], client.dpopAlgorithms),
      ).rejects.toBeInstanceOf(DpopKeyUnsatisfiableError)
      expect(generateKey).not.toHaveBeenCalled()
    })
  })
})
