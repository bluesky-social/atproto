import { describe, expect, it } from 'vitest'
import type { Jwks } from '@atproto/jwk'
import {
  type OAuthAuthorizationServerMetadata,
  type OAuthClientMetadata,
  type OAuthClientMetadataInput,
  oauthClientIdDiscoverableSchema,
  oauthClientMetadataSchema,
} from '@atproto/oauth-types'
import { SimpleStoreMemory } from '@atproto-labs/simple-store-memory'
import { ClientManager } from './client-manager.js'

const CLIENT_ID = oauthClientIdDiscoverableSchema.parse(
  'https://germdm.app/oauth/client-metadata.json',
)

function createClientManager() {
  return new ClientManager(
    {} as OAuthAuthorizationServerMetadata,
    {},
    null,
    null,
    async () => {
      throw new Error('Unexpected fetch')
    },
    new SimpleStoreMemory<string, Jwks>({ max: 10 }),
    new SimpleStoreMemory<string, OAuthClientMetadata>({ max: 10 }),
  )
}

function parseMetadata(overrides: Partial<OAuthClientMetadataInput> = {}) {
  return oauthClientMetadataSchema.parse({
    client_id: CLIENT_ID,
    redirect_uris: ['https://germdm.app/callback'],
    scope: 'atproto',
    token_endpoint_auth_method: 'none',
    dpop_bound_access_tokens: true,
    ...overrides,
  })
}

describe(ClientManager, () => {
  describe('validateDiscoverableClientMetadata', () => {
    it('accepts a client_uri on a different origin than the client_id', () => {
      const manager = createClientManager()
      const metadata = parseMetadata({
        client_uri: 'https://germnetwork.com',
      })

      expect(
        manager.validateDiscoverableClientMetadata(CLIENT_ID, metadata),
      ).toBe(metadata)
    })

    it('accepts a client_uri with a non-parent path on the same origin', () => {
      const manager = createClientManager()
      const metadata = parseMetadata({
        client_uri: 'https://germdm.app/about',
      })

      expect(
        manager.validateDiscoverableClientMetadata(CLIENT_ID, metadata),
      ).toBe(metadata)
    })

    it('rejects non-https loopback client_uri values for discoverable clients', () => {
      const manager = createClientManager()

      for (const client_uri of [
        'http://127.0.0.1:8080/',
        'http://localhost:8080/',
        'http://[::1]:8080/',
      ]) {
        const metadata = parseMetadata({ client_uri })
        expect(() =>
          manager.validateDiscoverableClientMetadata(CLIENT_ID, metadata),
        ).toThrow('client_uri must use the "https:" protocol')
      }
    })

    it('rejects non-web client_uri values during schema validation', () => {
      expect(() =>
        parseMetadata({ client_uri: 'javascript:alert(1)' }),
      ).toThrow()
      expect(() => parseMetadata({ client_uri: 'not a url' })).toThrow()
      expect(() =>
        parseMetadata({ client_uri: 'http://germnetwork.com' }),
      ).toThrow()
    })

    it('still enforces reverse-domain private-use redirect URIs', () => {
      const manager = createClientManager()
      const metadata = parseMetadata({
        redirect_uris: ['com.other.app:/callback'],
      })

      expect(() =>
        manager.validateDiscoverableClientMetadata(CLIENT_ID, metadata),
      ).toThrow(/fully qualified domain name \(FQDN\) of the client_id/)
    })
  })
})
