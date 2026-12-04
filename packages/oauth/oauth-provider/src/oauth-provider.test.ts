import crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type {
  OAuthAuthorizationRequestParameters,
  OAuthAuthorizationRequestQuery,
} from '@atproto/oauth-types'
import type { AccountStore } from './account/account-store.js'
import { Client } from './client/client.js'
import type { DeviceId } from './device/device-id.js'
import { AuthorizationError } from './errors/authorization-error.js'
import { InvalidRequestError } from './errors/invalid-request-error.js'
import { RateLimitExceededError } from './errors/rate-limit-exceeded-error.js'
import {
  AccessTokenMode,
  JoseKey,
  Keyset,
  OAuthProvider,
  type OAuthProviderOptions,
  type RateLimiterFactory,
  type RateLimitsOptions,
  clientIpKey,
} from './oauth-provider.js'

const ISSUER = 'https://pds.example'
const CLIENT_ID = 'https://client.example/client-metadata.json'
const DEVICE = {
  deviceId: `dev-${'a'.repeat(32)}` as DeviceId,
  deviceMetadata: { ipAddress: '203.0.113.9', userAgent: 'test', port: 443 },
}
const AUTHORIZATION_REQUEST_LIMITER = 'oauth-authorization-request-block-0'

const clientMetadata = {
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

const parameters: OAuthAuthorizationRequestParameters = {
  client_id: CLIENT_ID,
  redirect_uri: 'https://client.example/cb',
  response_type: 'code',
  scope: 'atproto',
  code_challenge: 'a'.repeat(43),
  code_challenge_method: 'S256',
  state: 'xyz',
}

const requestObject: OAuthAuthorizationRequestQuery = {
  client_id: CLIENT_ID,
  request: 'eyJhbGciOiJub25lIn0.eyJpc3MiOiJ4In0.',
}

async function setup({
  metadata,
  policies,
}: {
  metadata?: OAuthProviderOptions['metadata']
  policies?: RateLimitsOptions['policies']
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
    keyset: new Keyset([
      await JoseKey.fromKeyLike(crypto.randomBytes(32), 'k1', 'HS256'),
    ]),
    safeFetch: globalThis.fetch,
    accessTokenMode: AccessTokenMode.stateless,
    metadata,
    rateLimits: { factory, policies },
  })

  const client = new Client(CLIENT_ID, clientMetadata as never, undefined, {
    isFirstParty: false,
    isTrusted: false,
  })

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
    requests,
    pushAuthorizationRequest,
    authorizationRequestsConsumed,
  }
}

function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => expect.fail('Expected the promise to reject'),
    (err: unknown) => err,
  )
}

describe('OAuthProvider.authorize()', () => {
  describe('when PAR is required (default)', () => {
    it('advertises PAR as required', async () => {
      const { provider } = await setup()

      expect(provider.metadata.require_pushed_authorization_requests).toBe(true)
    })

    it.each([
      ['plain parameters', parameters],
      ['a request object', requestObject],
    ])(
      'refuses authorization requests passed as %s, without redirecting',
      async (_, query) => {
        const { provider, requests, authorizationRequestsConsumed } =
          await setup()

        const err = await rejectionOf(provider.authorize(query, DEVICE))

        expect(err).toBeInstanceOf(InvalidRequestError)
        expect(err).not.toBeInstanceOf(AuthorizationError)
        expect(err).toMatchObject({
          error: 'invalid_request',
          error_description: 'Pushed authorization request required',
        })
        expect(requests.size).toBe(0)
        expect(authorizationRequestsConsumed()).toHaveLength(0)
      },
    )

    it('accepts pushed authorization requests', async () => {
      const { provider, pushAuthorizationRequest } = await setup()

      const query = await pushAuthorizationRequest()
      const result = await provider.authorize(query, DEVICE)

      expect(result).toMatchObject({ requestUri: query.request_uri })
    })
  })

  describe('when PAR is not required', () => {
    const metadata = { require_pushed_authorization_requests: false }

    it('does not advertise PAR as required', async () => {
      const { provider } = await setup({ metadata })

      expect(provider.metadata.require_pushed_authorization_requests).toBe(
        false,
      )
    })

    it('accepts authorization requests passed by value, rate limiting them', async () => {
      const { provider, requests, authorizationRequestsConsumed } = await setup(
        { metadata },
      )

      const result = await provider.authorize(parameters, DEVICE)

      expect(result).not.toHaveProperty('redirect')
      expect(result).toMatchObject({
        parameters: { client_id: CLIENT_ID, state: 'xyz' },
        requestUri: expect.any(String),
      })
      expect(requests.size).toBe(1)
      expect(authorizationRequestsConsumed()).toHaveLength(1)
    })

    it('accepts pushed authorization requests, without rate limiting them', async () => {
      const {
        provider,
        pushAuthorizationRequest,
        authorizationRequestsConsumed,
      } = await setup({ metadata })

      const query = await pushAuthorizationRequest()
      const result = await provider.authorize(query, DEVICE)

      expect(result).toMatchObject({ requestUri: query.request_uri })
      expect(authorizationRequestsConsumed()).toHaveLength(0)
    })

    // https://datatracker.ietf.org/doc/html/rfc6749#section-4.1.2.1
    it.each([
      ['is otherwise valid', {}],
      ['carries an undeclared scope', { scope: 'atproto transition:generic' }],
      ['carries an unsupported parameter', { nonce: 'nonce' }],
    ])(
      'never redirects to a redirect_uri that is not registered, when the request %s',
      async (_, overrides) => {
        const { provider, requests } = await setup({ metadata })

        const err = await rejectionOf(
          provider.authorize(
            {
              ...parameters,
              ...overrides,
              redirect_uri: 'https://attacker.example/cb',
            },
            DEVICE,
          ),
        )

        if (err instanceof AuthorizationError) {
          expect(clientMetadata.redirect_uris).toContain(
            err.parameters.redirect_uri,
          )
        }
        expect(requests.size).toBe(0)
      },
    )

    it('refuses authorization requests passed by value past the rate limit, without redirecting', async () => {
      const { provider, requests } = await setup({
        metadata,
        policies: {
          'authorization-request': {
            block: [{ key: clientIpKey, points: 1, durationMs: 1000 }],
          },
        },
      })

      await provider.authorize(parameters, DEVICE)

      const err = await rejectionOf(provider.authorize(parameters, DEVICE))
      expect(err).toBeInstanceOf(RateLimitExceededError)
      expect(err).not.toBeInstanceOf(AuthorizationError)
      expect(requests.size).toBe(1)
    })
  })
})
