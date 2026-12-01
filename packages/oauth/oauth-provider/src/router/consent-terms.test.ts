import assert from 'node:assert'
import crypto from 'node:crypto'
import { once } from 'node:events'
import { createServer, request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import type { OAuthAuthorizationRequestParameters } from '@atproto/oauth-types'
import type { AccountStore } from '../account/account-store.js'
import { Client } from '../client/client.js'
import type { DeviceId } from '../device/device-id.js'
import { asHandler } from '../lib/http/middleware.js'
import type { OAuthHooks } from '../oauth-hooks.js'
import {
  AccessTokenMode,
  JoseKey,
  Keyset,
  OAuthProvider,
} from '../oauth-provider.js'
import type { AuthorizationTerms } from '../types/authorization-terms.js'
import { createApiMiddleware } from './create-api-middleware.js'

/**
 * Terms listed by the `getAuthorizationTerms` hook must be accepted on the
 * consent screen. `/consent` refuses a consent missing one without ending the
 * request or telling the client. Driven over HTTP, like the consent screen.
 */

const ISSUER = 'https://bsky.social'
const DID = 'did:plc:consenttermsconsentterms'
const CLIENT_ID = 'https://client.example/client-metadata.json'
const DEVICE_ID = `dev-${'a'.repeat(32)}` as DeviceId
const SESSION_ID = 'ses-' + 'b'.repeat(32)
const CSRF = 'c'.repeat(24)
const SCOPE = 'atproto'

const TERMS: AuthorizationTerms = {
  id: 'example-terms:1',
  links: [
    {
      title: 'Example Terms of Service',
      href: 'https://example.com/tos',
      rel: 'terms-of-service',
    },
    {
      title: { en: 'Example Privacy Policy' },
      href: 'https://example.com/privacy',
      rel: 'privacy-policy',
    },
  ],
}

const clientMetadata = {
  client_id: CLIENT_ID,
  client_name: 'Client',
  client_uri: 'https://client.example',
  redirect_uris: ['https://client.example/cb'],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  scope: SCOPE,
  token_endpoint_auth_method: 'client_secret_basic',
  dpop_bound_access_tokens: true,
  application_type: 'web',
}

const account = {
  did: DID,
  handle: 'user.test',
  email: 'user@example.com',
  emailVerified: true,
  emailAuthFactor: false,
  deactivated: false,
  pds: 'did:web:pds.test',
}

const authorizationRequest: OAuthAuthorizationRequestParameters = {
  client_id: CLIENT_ID,
  redirect_uri: 'https://client.example/cb',
  response_type: 'code',
  scope: SCOPE,
  code_challenge: 'a'.repeat(43),
  code_challenge_method: 'S256',
  state: 'xyz',
}

type Authorized = Parameters<NonNullable<OAuthHooks['onAuthorized']>>[0]
type ListTerms = Parameters<NonNullable<OAuthHooks['getAuthorizationTerms']>>[0]

/**
 * A provider whose hook lists {@link TERMS} until the account accepts them,
 * as a service asking only once per account would.
 */
async function startServer({ withTerms }: { withTerms: boolean }) {
  const authorized: Authorized[] = []
  const termsCalls: ListTerms[] = []
  const acceptedBy = new Set<string>()
  const authorizedClients = new Map<
    string,
    { authorizedScopes: readonly string[] }
  >()
  const requests = new Map()
  const devices = new Map<string, Record<string, unknown>>([
    [
      DEVICE_ID,
      {
        sessionId: SESSION_ID,
        ipAddress: '203.0.113.9',
        userAgent: 'test',
        lastSeenAt: new Date(),
      },
    ],
  ])
  const deviceAccount = () => ({
    deviceId: DEVICE_ID,
    deviceData: devices.get(DEVICE_ID),
    account,
    authorizedClients,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  const noop = async () => {}

  // Only the members this test reaches are real; the rest are inert.
  const store = {
    authenticateAccount: noop,
    createAccount: noop,
    deactivateAccount: noop,
    deleteAccountConfirm: noop,
    deleteAccountRequest: noop,
    enableEmailAuthFactor: noop,
    disableEmailAuthFactor: noop,
    getAccount: async () => ({ account, authorizedClients }),
    getDeviceAccount: async (deviceId: string, did: string) =>
      deviceId === DEVICE_ID && did === DID ? deviceAccount() : null,
    listDeviceAccounts: async () => [deviceAccount()],
    reactivateAccount: noop,
    removeDeviceAccount: noop,
    resetPasswordConfirm: noop,
    resetPasswordRequest: noop,
    async setAuthorizedClient(
      _did: string,
      clientId: string,
      data: { authorizedScopes: readonly string[] },
    ) {
      authorizedClients.set(clientId, data)
    },
    updateEmailConfirm: noop,
    updateEmailRequest: async () => ({ tokenRequired: false }),
    updateHandle: noop,
    upsertDeviceAccount: noop,
    verifyEmailConfirm: noop,
    verifyEmailRequest: noop,
    verifyHandleAvailability: noop,
    createDevice: async (id: string, data: never) => devices.set(id, data),
    readDevice: async (id: string) => devices.get(id) ?? null,
    updateDevice: async (id: string, data: Record<string, unknown>) =>
      devices.set(id, { ...devices.get(id), ...data }),
    deleteDevice: async (id: string) => devices.delete(id),
    findLexicon: async () => null,
    storeLexicon: noop,
    deleteLexicon: noop,
    createRequest: async (id: string, data: never) => requests.set(id, data),
    readRequest: async (id: string) => requests.get(id) ?? null,
    async updateRequest(id: string, data: Record<string, unknown>) {
      const current = requests.get(id)
      if (current) requests.set(id, { ...current, ...data })
    },
    deleteRequest: async (id: string) => requests.delete(id),
    consumeRequestCode: async () => null,
    createToken: noop,
    readToken: async () => null,
    deleteToken: noop,
    rotateToken: noop,
    findTokenByRefreshToken: async () => null,
    findTokenByCode: async () => null,
    listAccountTokens: async () => [],
    unique: async () => true,
    findClient: async () => clientMetadata,
  }

  const keyset = new Keyset([
    await JoseKey.fromKeyLike(crypto.randomBytes(32), 'k1', 'HS256'),
  ])

  const provider = new OAuthProvider({
    store: store as unknown as AccountStore,
    issuer: ISSUER,
    keyset,
    safeFetch: globalThis.fetch,
    accessTokenMode: AccessTokenMode.stateless,
    getAuthorizationTerms: withTerms
      ? (data) => {
          termsCalls.push(data)
          return acceptedBy.has(data.account.did) ? [] : [TERMS]
        }
      : undefined,
    onAuthorized: (data) => {
      authorized.push(data)
      for (const terms of data.acceptedTerms) {
        if (terms.id === TERMS.id) acceptedBy.add(data.account.did)
      }
    },
  })

  // Client resolution is stubbed: a real fetch of client metadata is not what
  // is under test.
  provider.clientManager.getClient = async () =>
    new Client(CLIENT_ID, clientMetadata as never, undefined, {
      isFirstParty: false,
      isTrusted: false,
    })

  const server = createServer(asHandler(createApiMiddleware(provider, {})))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')

  const createRequest = async () => {
    const client = await provider.clientManager.getClient(CLIENT_ID)
    const { requestUri } =
      await provider.requestManager.createAuthorizationRequest(
        client,
        { method: 'none' },
        authorizationRequest,
        DEVICE_ID,
      )
    return requestUri
  }

  /**
   * Posts `body` to the API `endpoint` in the context of `requestUri`, with
   * the headers a same-origin form submission carries. node:http rather than
   * fetch(): Sec-Fetch-* are forbidden header names.
   */
  const post = (endpoint: string, requestUri: string, body: object) => {
    const referer = new URL('/oauth/authorize', ISSUER)
    for (const [key, value] of Object.entries(authorizationRequest)) {
      referer.searchParams.set(key, String(value))
    }
    referer.searchParams.set('request_uri', requestUri)

    return new Promise<{ status: number; json: any }>((resolve, reject) => {
      const payload = JSON.stringify({ did: DID, ...body })
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port: (server.address() as AddressInfo).port,
          method: 'POST',
          path: `/@atproto/oauth-provider/~api${endpoint}`,
          headers: {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(payload),
            cookie: `dev-id=${DEVICE_ID}; ses-id=${SESSION_ID}; csrf-token=${CSRF}`,
            'x-csrf-token': CSRF,
            'sec-fetch-mode': 'same-origin',
            'sec-fetch-site': 'same-origin',
            origin: ISSUER,
            referer: referer.href,
          },
        },
        (res) => {
          let text = ''
          res.on('data', (chunk) => (text += chunk))
          res.on('end', () =>
            resolve({ status: res.statusCode ?? 0, json: JSON.parse(text) }),
          )
        },
      )
      req.on('error', reject)
      req.end(payload)
    })
  }

  return {
    authorized,
    termsCalls,
    createRequest,
    post,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

describe('/consent and the terms listed by getAuthorizationTerms', () => {
  let current: Awaited<ReturnType<typeof startServer>> | undefined
  const start = async (options: { withTerms: boolean }) =>
    (current = await startServer(options))

  afterEach(async () => {
    await current?.close()
    current = undefined
  })

  it('lists the terms the account must accept', async () => {
    const { createRequest, post, termsCalls } = await start({
      withTerms: true,
    })
    const requestUri = await createRequest()

    const { status, json } = await post('/consent-terms', requestUri, {})
    assert(status === 200, `unexpected response: ${status}`)
    expect(json).toEqual({ terms: [TERMS] })

    const [call] = termsCalls
    expect(call?.account.did).toBe(DID)
    expect(call?.client.id).toBe(CLIENT_ID)
    expect(call?.parameters.scope).toBe(SCOPE)
    expect(call?.permissionSets).toBeInstanceOf(Map)
  })

  it('keeps the user on the consent screen until the terms are accepted', async () => {
    const { createRequest, post, authorized } = await start({
      withTerms: true,
    })
    const requestUri = await createRequest()

    for (const acceptedTerms of [undefined, [], ['other-terms']]) {
      const { status, json } = await post('/consent', requestUri, {
        acceptedTerms,
      })
      // An error for the consent screen, not a redirect to the client
      expect(status).toBe(400)
      expect(json.url).toBeUndefined()
      expect(json.error).toBe('invalid_request')
    }
    expect(authorized).toHaveLength(0)

    // The request is still usable
    const { status, json } = await post('/consent', requestUri, {
      acceptedTerms: [TERMS.id],
    })
    assert(status === 200, `unexpected response: ${status}`)
    expect(new URL(json.url).searchParams.get('code')).toBeTruthy()

    expect(authorized).toHaveLength(1)
    expect(authorized[0]!.acceptedTerms).toEqual([TERMS])
  })

  it('stops asking once the account accepted the terms', async () => {
    const { createRequest, post } = await start({ withTerms: true })

    await post('/consent', await createRequest(), {
      acceptedTerms: [TERMS.id],
    })

    const { json } = await post('/consent-terms', await createRequest(), {})
    expect(json).toEqual({ terms: [] })

    const { status } = await post('/consent', await createRequest(), {})
    expect(status).toBe(200)
  })

  it('asks for nothing without the hook', async () => {
    const { createRequest, post, authorized } = await start({
      withTerms: false,
    })

    const { json } = await post('/consent-terms', await createRequest(), {})
    expect(json).toEqual({ terms: [] })

    const { status } = await post('/consent', await createRequest(), {})
    expect(status).toBe(200)
    expect(authorized[0]!.acceptedTerms).toEqual([])
  })
})
