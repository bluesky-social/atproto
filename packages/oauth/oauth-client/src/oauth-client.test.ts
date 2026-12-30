import { describe, expect, it, vi } from 'vitest'
import type { Key } from '@atproto/jwk'
import {
  type AtprotoOAuthScope,
  buildAtprotoLoopbackClientMetadata,
} from '@atproto/oauth-types'
import type { Fetch } from '@atproto-labs/fetch'
import { SimpleStoreMemory } from '@atproto-labs/simple-store-memory'
import { OAuthClient, type OAuthClientOptions } from './oauth-client.js'
import { OAuthSession } from './oauth-session.js'
import type { Session, SessionStore } from './session-getter.js'
import type { StateStore } from './state-store.js'

const DID = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'
const ISSUER = 'https://entryway.example.com'

// Only the members used to restore a session (see fetch-dpop.test.ts)
const dpopKey = {
  algorithms: ['ES256'],
  bareJwk: { kty: 'EC' },
  createJwt: async () => 'jwt',
} as unknown as Key

/** Serves the metadata of the authorization server, and nothing else */
const authorizationServer: Fetch<unknown> = async (input) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.href !== `${ISSUER}/.well-known/oauth-authorization-server`) {
    return new Response(null, { status: 404 })
  }
  return Response.json({
    issuer: ISSUER,
    authorization_endpoint: `${ISSUER}/oauth/authorize`,
    token_endpoint: `${ISSUER}/oauth/token`,
    token_endpoint_auth_methods_supported: ['none'],
    dpop_signing_alg_values_supported: ['ES256'],
    client_id_metadata_document_supported: true,
  })
}

/** A client with a stored session of {@link DID}'s */
async function buildClient(options: Partial<OAuthClientOptions>) {
  const sessionStore = new SimpleStoreMemory<string, Session>({ max: 10 })
  await sessionStore.set(DID, {
    dpopKey,
    authMethod: { method: 'none' },
    tokenSet: {
      iss: ISSUER,
      sub: DID,
      aud: 'https://pds.example.com',
      scope: 'atproto' as AtprotoOAuthScope,
      access_token: 'access-token',
      token_type: 'DPoP',
    },
  })

  return new OAuthClient({
    responseMode: 'query',
    clientMetadata: buildAtprotoLoopbackClientMetadata({
      scope: 'atproto',
      redirect_uris: ['http://127.0.0.1/callback'],
    }),
    handleResolver: 'https://handle-resolver.example.com',
    runtimeImplementation: {
      createKey: async () => {
        throw new Error('Not used')
      },
      getRandomValues: (length) => new Uint8Array(length),
      digest: async () => new Uint8Array(32),
    },
    stateStore: new SimpleStoreMemory({ max: 10 }) as StateStore,
    sessionStore: sessionStore as SessionStore,
    ...options,
  })
}

describe(OAuthClient, () => {
  it('requires a safeFetch outside of an end-user device', async () => {
    await expect(buildClient({})).rejects.toThrow(TypeError)
  })

  it('restores sessions with the safeFetch given', async () => {
    const client = await buildClient({ safeFetch: authorizationServer })

    const session = await client.restore(DID, false)

    expect(session).toBeInstanceOf(OAuthSession)
    expect(session.did).toBe(DID)
  })

  // As on an end-user device, where getSafeFetch() defaults to it
  it('restores sessions with globalThis.fetch as safeFetch', async () => {
    using _ = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(authorizationServer)
    const client = await buildClient({ safeFetch: globalThis.fetch })

    const session = await client.restore(DID, false)

    expect(session).toBeInstanceOf(OAuthSession)
  })
})
