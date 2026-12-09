import { describe, expect, test } from 'vitest'
import { Keyset } from '@atproto/jwk'
import { generateKey } from '@atproto/jwk-node'
import { oauthClientMetadataSchema } from '@atproto/oauth-types'
import { SimpleStoreMemory } from '@atproto-labs/simple-store-memory'
import { InvalidClientMetadataError } from '../errors/invalid-client-metadata-error.js'
import { buildMetadata } from '../metadata/build-metadata.js'
import type { ClientId } from './client-id.js'
import { ClientManager } from './client-manager.js'

// Neither discoverable (path is "/") nor loopback: read from the store
const CLIENT_ID = 'https://client.example.com/' as ClientId

async function getClient(overrides: Record<string, unknown>) {
  const key = await generateKey(['ES256'], { kid: 'key-1' })
  const metadata = oauthClientMetadataSchema.parse({
    client_id: CLIENT_ID,
    redirect_uris: ['https://client.example.com/cb'],
    grant_types: ['authorization_code'],
    response_types: ['code'],
    scope: 'atproto',
    application_type: 'web',
    dpop_bound_access_tokens: true,
    token_endpoint_auth_method: 'private_key_jwt',
    token_endpoint_auth_signing_alg: 'ES256',
    jwks: new Keyset([key]).toJSON(),
    ...overrides,
  })

  const manager = new ClientManager(
    buildMetadata('https://pds.example'),
    {},
    { findClient: () => metadata },
    null,
    globalThis.fetch,
    new SimpleStoreMemory({ max: 1 }),
    new SimpleStoreMemory({ max: 1 }),
  )

  return manager.getClient(CLIENT_ID)
}

describe(ClientManager, () => {
  describe('getClient', () => {
    test.each([
      { note: 'ES256', token_endpoint_auth_signing_alg: 'ES256' },
      { note: 'Ed25519', token_endpoint_auth_signing_alg: 'Ed25519' },
      { note: 'RS256', token_endpoint_auth_signing_alg: 'RS256' },
    ])(
      'accepts a client authenticating with $note',
      async ({ token_endpoint_auth_signing_alg }) => {
        await expect(
          getClient({ token_endpoint_auth_signing_alg }),
        ).resolves.toBeTruthy()
      },
    )

    test.each([
      { note: 'HS256', token_endpoint_auth_signing_alg: 'HS256' },
      { note: 'Ed448', token_endpoint_auth_signing_alg: 'Ed448' },
      { note: 'none', token_endpoint_auth_signing_alg: 'none' },
    ])(
      'refuses a client authenticating with $note',
      async ({ token_endpoint_auth_signing_alg }) => {
        await expect(
          getClient({ token_endpoint_auth_signing_alg }),
        ).rejects.toBeInstanceOf(InvalidClientMetadataError)
      },
    )

    // "none" is refused when a request object is used, not at load
    test.each([
      { note: 'none', request_object_signing_alg: 'none' },
      { note: 'ES256', request_object_signing_alg: 'ES256' },
    ])(
      'accepts request objects signed with $note',
      async ({ request_object_signing_alg }) => {
        await expect(
          getClient({ request_object_signing_alg }),
        ).resolves.toBeTruthy()
      },
    )

    test.each([
      { note: 'HS256', request_object_signing_alg: 'HS256' },
      { note: 'RS1', request_object_signing_alg: 'RS1' },
    ])(
      'refuses request objects signed with $note',
      async ({ request_object_signing_alg }) => {
        await expect(
          getClient({ request_object_signing_alg }),
        ).rejects.toBeInstanceOf(InvalidClientMetadataError)
      },
    )
  })
})
