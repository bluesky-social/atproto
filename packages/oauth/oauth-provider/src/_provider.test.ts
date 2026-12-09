import crypto from 'node:crypto'
import type { Jwks } from '@atproto/jwk'
import type {
  OAuthAuthorizationRequestParameters,
  OAuthAuthorizationRequestQuery,
} from '@atproto/oauth-types'
import type { AccountStore } from './account/account-store.js'
import { Client } from './client/client.js'
import type { DeviceId } from './device/device-id.js'
import {
  AccessTokenMode,
  Keyset,
  OAuthProvider,
  type OAuthProviderOptions,
  type RateLimiterFactory,
  type RateLimitsOptions,
  importKey,
} from './oauth-provider.js'

export const ISSUER = 'https://pds.example'
export const CLIENT_ID = 'https://client.example/client-metadata.json'
export const DEVICE = {
  deviceId: `dev-${'a'.repeat(32)}` as DeviceId,
  deviceMetadata: { ipAddress: '203.0.113.9', userAgent: 'test', port: 443 },
}
const AUTHORIZATION_REQUEST_LIMITER = 'oauth-authorization-request-block-0'

export const clientMetadata = {
  client_id: CLIENT_ID,
  client_name: 'Client',
  client_uri: 'https://client.example',
  redirect_uris: ['https://client.example/cb'],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  scope: 'atproto',
  token_endpoint_auth_method: 'none',
  dpop_bound_access_tokens: true,
  application_type: 'web',
}

export const parameters: OAuthAuthorizationRequestParameters = {
  client_id: CLIENT_ID,
  redirect_uri: 'https://client.example/cb',
  response_type: 'code',
  scope: 'atproto',
  code_challenge: 'a'.repeat(43),
  code_challenge_method: 'S256',
  state: 'xyz',
}

// A signed request object ({"alg":"ES256"}, {"iss":"x"}), with a dummy signature
export const requestObject: OAuthAuthorizationRequestQuery = {
  client_id: CLIENT_ID,
  request: `eyJhbGciOiJFUzI1NiJ9.eyJpc3MiOiJ4In0.${'A'.repeat(86)}`,
}

/**
 * An {@link OAuthProvider} backed by an in-memory store, whose client resolution
 * is stubbed and whose rate limiters record the limiters they consume.
 */
export async function setupProvider({
  metadata,
  policies,
  keyset = new Keyset([
    importKey(
      { format: 'raw-secret', key: crypto.randomBytes(32), alg: 'HS256' },
      { kid: 'k1' },
    ),
  ]),
  client: { metadata: clientMetadataOverrides, jwks } = {},
}: {
  metadata?: OAuthProviderOptions['metadata']
  policies?: RateLimitsOptions['policies']
  keyset?: Keyset
  client?: { metadata?: Record<string, unknown>; jwks?: Jwks }
} = {}) {
  const requests = new Map<string, unknown>()
  const consumed: string[] = []
  const noop = async () => {}

  // Only the members authorize() reaches are real; the rest are inert.
  const store = {
    authenticateAccount: noop,
    createAccount: noop,
    deactivateAccount: noop,
    deleteAccountConfirm: noop,
    deleteAccountRequest: noop,
    enableEmailAuthFactor: noop,
    disableEmailAuthFactor: noop,
    getAccount: async () => null,
    getDeviceAccount: async () => null,
    listDeviceAccounts: async () => [],
    reactivateAccount: noop,
    removeDeviceAccount: noop,
    resetPasswordConfirm: noop,
    resetPasswordRequest: noop,
    setAuthorizedClient: noop,
    updateEmailConfirm: noop,
    updateEmailRequest: async () => ({ tokenRequired: false }),
    updateHandle: noop,
    upsertDeviceAccount: noop,
    verifyEmailConfirm: noop,
    verifyEmailRequest: noop,
    verifyHandleAvailability: noop,
    createDevice: noop,
    readDevice: async () => null,
    updateDevice: noop,
    deleteDevice: noop,
    findLexicon: async () => null,
    storeLexicon: noop,
    deleteLexicon: noop,
    createRequest: async (id: string, data: unknown) => {
      requests.set(id, data)
    },
    readRequest: async (id: string) => requests.get(id) ?? null,
    async updateRequest(id: string, data: Record<string, unknown>) {
      const current = requests.get(id) as Record<string, unknown> | undefined
      if (current) requests.set(id, { ...current, ...data })
    },
    deleteRequest: async (id: string) => {
      requests.delete(id)
    },
    consumeRequestCode: async () => null,
    createToken: noop,
    readToken: async () => null,
    deleteToken: noop,
    rotateToken: noop,
    findTokenByRefreshToken: async () => null,
    findTokenByCode: async () => null,
    listAccountTokens: async () => [],
  }

  // Fixed window limiter that never expires, recording the consumed limiters
  const factory: RateLimiterFactory = ({ name, points }) => {
    const hits = new Map<string, number>()
    return {
      consume: async (key, n) => {
        consumed.push(name)
        const count = (hits.get(key) ?? 0) + n
        hits.set(key, count)
        return { remainingPoints: points - count, msBeforeNext: 1000 }
      },
    }
  }

  const provider = new OAuthProvider({
    store: store as unknown as AccountStore,
    issuer: ISSUER,
    keyset,
    safeFetch: globalThis.fetch,
    accessTokenMode: AccessTokenMode.stateless,
    metadata,
    rateLimits: { factory, policies },
  })

  const client = new Client(
    CLIENT_ID,
    { ...clientMetadata, ...clientMetadataOverrides } as never,
    jwks,
    { isFirstParty: false, isTrusted: false },
  )

  // Client resolution is stubbed: fetching client metadata is not under test.
  provider.clientManager.getClient = async () => client

  const pushAuthorizationRequest = async () => {
    const { requestUri } =
      await provider.requestManager.createAuthorizationRequest(
        client,
        { method: 'none' },
        parameters,
        null,
      )
    return { client_id: CLIENT_ID, request_uri: requestUri }
  }

  const authorizationRequestsConsumed = () =>
    consumed.filter((name) => name.startsWith(AUTHORIZATION_REQUEST_LIMITER))

  return {
    provider,
    client,
    requests,
    pushAuthorizationRequest,
    authorizationRequestsConsumed,
  }
}
