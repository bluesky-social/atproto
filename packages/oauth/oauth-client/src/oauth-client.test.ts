import { describe, expect, it, test, vi } from 'vitest'
import type { AtprotoDid } from '@atproto/did'
import { JWS_ALGORITHMS, type JwsAlgorithm } from '@atproto/jwk'
import type { OAuthResolver } from '@atproto/oauth-resolver'
import type { OAuthAuthorizationServerMetadata } from '@atproto/oauth-types'
import type { IdentityResolver } from '@atproto-labs/identity-resolver'
import { SimpleStoreMemory } from '@atproto-labs/simple-store-memory'
import { DpopKeyUnsatisfiableError } from './errors/dpop-key-unsatisfiable-error.js'
import { OAuthClient, type OAuthClientOptions } from './oauth-client.js'
import type { RuntimeKeyFactory } from './runtime-implementation.js'
import { DEFAULT_DPOP_ALGORITHMS } from './runtime.js'
import type { Session, SessionStore } from './session-getter.js'
import type { InternalStateData } from './state-store.js'

const SUB = 'did:plc:ewvi7nxzyoun6zhxrhs64oiz' satisfies AtprotoDid
const ISSUER = 'https://as.example.com'

class CreateKeyCalled extends Error {}

function makeClient(options: Partial<OAuthClientOptions> = {}) {
  const createKey = vi.fn<RuntimeKeyFactory>(() => {
    throw new CreateKeyCalled()
  })
  const stateStore = new SimpleStoreMemory<string, InternalStateData>({
    max: 10,
  })
  const sessions = new Map<string, Session>()
  const sessionStore = {
    get: vi.fn(async (sub: string) => sessions.get(sub)),
    set: vi.fn(async (sub: string, session: Session) => {
      sessions.set(sub, session)
    }),
    del: vi.fn(async (sub: string) => {
      sessions.delete(sub)
    }),
  } satisfies SessionStore

  const client = new OAuthClient({
    responseMode: 'query',
    clientMetadata: {
      client_id: 'https://client.example.com/client-metadata.json',
      redirect_uris: ['https://client.example.com/callback'],
      scope: 'atproto',
      token_endpoint_auth_method: 'none',
    },
    stateStore,
    sessionStore,
    identityResolver: {} as IdentityResolver,
    runtimeImplementation: {
      createKey,
      getSupportedAlgorithms: () => JWS_ALGORITHMS,
      getRandomValues: (n) => crypto.getRandomValues(new Uint8Array(n)),
      digest: async (data) =>
        new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
    },
    ...options,
  })

  return { client, createKey, stateStore, sessions, sessionStore }
}

function mockServer(
  oauthResolver: OAuthResolver,
  dpopAlgs: string[] | undefined,
) {
  vi.spyOn(oauthResolver, 'resolve').mockResolvedValue({
    metadata: {
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/oauth/authorize`,
      token_endpoint: `${ISSUER}/oauth/token`,
      token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
      dpop_signing_alg_values_supported: dpopAlgs,
    } as OAuthAuthorizationServerMetadata,
  } as Awaited<ReturnType<OAuthResolver['resolve']>>)
}

describe(OAuthClient, () => {
  describe('dpopAlgorithms', () => {
    it('defaults to the short asymmetric session algorithms', () => {
      const { client } = makeClient()
      expect(client.dpopAlgorithms).toBe(DEFAULT_DPOP_ALGORITHMS)
    })

    it('is validated at construction', () => {
      expect(() =>
        makeClient({ dpopAlgorithms: ['HS256' as JwsAlgorithm] }),
      ).toThrow(TypeError)
    })
  })

  describe('authorize', () => {
    test.each<{
      note: string
      dpopAlgorithms?: JwsAlgorithm[]
      server?: string[]
      expected: JwsAlgorithm[]
    }>([
      {
        note: 'ML-DSA-44 where the server lists it',
        dpopAlgorithms: ['ML-DSA-44', 'ES256'],
        server: ['ES256', 'ML-DSA-44'],
        expected: ['ML-DSA-44', 'ES256'],
      },
      {
        note: 'ES256 where the server does not list ML-DSA-44',
        dpopAlgorithms: ['ML-DSA-44', 'ES256'],
        server: ['ES256K', 'ES256'],
        expected: ['ES256'],
      },
      {
        note: 'ES256 for a server listing no algorithm',
        server: undefined,
        expected: ['ES256'],
      },
    ])(
      'creates a DPoP key for $note',
      async ({ dpopAlgorithms, server, expected }) => {
        const { client, createKey } = makeClient({ dpopAlgorithms })
        mockServer(client.oauthResolver, server)

        await expect(client.authorize('alice.example.com')).rejects.toThrow(
          CreateKeyCalled,
        )
        expect(createKey).toHaveBeenCalledWith(expected)
      },
    )

    it('fails before creating a key when no algorithm fits', async () => {
      const { client, createKey, stateStore } = makeClient()
      mockServer(client.oauthResolver, ['ML-DSA-44'])
      const setState = vi.spyOn(stateStore, 'set')

      await expect(
        client.authorize('alice.example.com'),
      ).rejects.toBeInstanceOf(DpopKeyUnsatisfiableError)
      expect(createKey).not.toHaveBeenCalled()
      expect(setState).not.toHaveBeenCalled()
    })
  })

  describe('restore', () => {
    it('deletes a session whose DPoP key the server no longer accepts', async () => {
      const onSessionDeleted = vi.fn()
      const { client, sessions, sessionStore } = makeClient({
        onSessionDeleted,
      })
      sessions.set(SUB, {
        dpopKey: { algorithms: ['ES256K'] } as unknown as Session['dpopKey'],
        authMethod: { method: 'none' },
        tokenSet: {
          iss: ISSUER,
          sub: SUB,
          aud: 'https://pds.example.com',
          scope: 'atproto',
          access_token: 'access',
          refresh_token: 'refresh',
          token_type: 'DPoP',
          expires_at: new Date(Date.now() + 3600e3).toISOString(),
        },
      })
      const error = new DpopKeyUnsatisfiableError('No common algorithm')
      vi.spyOn(client.serverFactory, 'fromIssuer').mockRejectedValue(error)

      await expect(client.restore(SUB)).rejects.toBe(error)
      expect(sessionStore.del).toHaveBeenCalledWith(SUB)
      expect(onSessionDeleted).toHaveBeenCalledWith(SUB, error)
    })
  })
})
