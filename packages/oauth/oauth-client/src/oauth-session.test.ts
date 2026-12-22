import { describe, expect, expectTypeOf, it, test, vi } from 'vitest'
import type { Key } from '@atproto/jwk'
import type { AtprotoOAuthScope } from '@atproto/oauth-types'
import type { FetchHandlerObject } from '@atproto/xrpc'
import { SimpleStoreMemory } from '@atproto-labs/simple-store-memory'
import type { OAuthServerAgent, TokenSet } from './oauth-server-agent.js'
import { OAuthSession } from './oauth-session.js'
import type { SessionGetter } from './session-getter.js'

const DID = 'did:plc:alice'
const PDS = 'https://pds.test'

// Only the members used by dpopFetchWrapper (see fetch-dpop.test.ts)
const key = {
  algorithms: ['ES256'],
  bareJwk: { kty: 'EC' },
  createJwt: async (_header: unknown, payload: unknown) =>
    JSON.stringify(payload),
} as unknown as Key

const tokenSet = (accessToken: string, aud = PDS): TokenSet => ({
  iss: 'https://entryway.test',
  sub: DID,
  aud,
  scope: 'atproto' as AtprotoOAuthScope,
  access_token: accessToken,
  token_type: 'DPoP',
})

const invalidTokenResponse = () =>
  new Response(null, {
    status: 401,
    headers: { 'WWW-Authenticate': 'DPoP error="invalid_token"' },
  })

/**
 * Makes `response` look like one returned by `fetch()` after following
 * redirects to `url`.
 */
function redirectedResponse(url: string, response: Response): Response {
  return Object.defineProperties(response, {
    redirected: { value: true },
    url: { value: url },
  })
}

/**
 * An {@link OAuthSession} whose token set is `initial`, and `fresh` once
 * refreshed, sending its requests to `handler`.
 */
function createSession(
  handler: (request: Request) => Response,
  { initial = tokenSet('a1'), fresh = tokenSet('a2') } = {},
) {
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) =>
    handler(new Request(input, init)),
  )
  const getSession = vi.fn(
    async (_sub: string, refresh?: boolean | 'auto') => ({
      tokenSet: refresh === true ? fresh : initial,
    }),
  )
  const delStored = vi.fn(async (_sub: string, _cause?: unknown) => {})

  const server = {
    dpopKey: key,
    serverMetadata: { dpop_signing_alg_values_supported: ['ES256'] },
    runtime: { sha256: async (value: string) => value },
    dpopNonces: new SimpleStoreMemory<string, string>({ max: 10 }),
  } as unknown as OAuthServerAgent
  const sessionGetter = { getSession, delStored } as unknown as SessionGetter

  const session = new OAuthSession(server, DID, sessionGetter, {
    safeFetch: fetch,
  })
  const lastRequest = () => new Request(...fetch.mock.lastCall!)

  return { session, fetch, getSession, delStored, lastRequest }
}

describe(OAuthSession, () => {
  describe('fetchHandler', () => {
    it('only accepts a path', () => {
      expectTypeOf<OAuthSession['fetchHandler']>()
        .parameter(0)
        .toEqualTypeOf<`/${string}`>()
    })

    it('can be used as the session manager of an @atproto/api Agent', () => {
      expectTypeOf<OAuthSession>().toExtend<FetchHandlerObject>()
    })

    it('only sends credentials to the token audience origin', async () => {
      const { session, lastRequest } = createSession(() => Response.json({}))

      // @ts-expect-error a caller can bypass the type
      await session.fetchHandler(`${PDS}/xrpc/io.example.test`, {})
      expect(lastRequest().url).toEqual(`${PDS}/xrpc/io.example.test`)
      expect(lastRequest().headers.get('authorization')).toEqual('DPoP a1')
      expect(lastRequest().headers.has('dpop')).toEqual(true)

      // @ts-expect-error a caller can bypass the type
      await session.fetchHandler('https://cdn.test/blob', {})
      expect(lastRequest().url).toEqual('https://cdn.test/blob')
      expect(lastRequest().headers.has('authorization')).toEqual(false)
      expect(lastRequest().headers.has('dpop')).toEqual(false)
    })

    test.each([
      { note: 'another origin', url: 'https://cdn.test/blob', refresh: false },
      { note: 'an invalid URL', url: '', refresh: false },
      { note: 'the PDS origin', url: `${PDS}/blob`, refresh: true },
    ])(
      'handles invalid token responses redirected to $note',
      async ({ url, refresh }) => {
        const { session, getSession, delStored } = createSession((request) =>
          request.headers.get('authorization') === 'DPoP a2'
            ? Response.json({})
            : redirectedResponse(url, invalidTokenResponse()),
        )

        const response = await session.fetchHandler('/xrpc/io.example.test', {})

        expect(response.status).toEqual(refresh ? 200 : 401)
        expect(getSession).toHaveBeenCalledTimes(refresh ? 2 : 1)
        expect(delStored).not.toHaveBeenCalled()
      },
    )

    it('does not delete the session when the retry is redirected to another origin', async () => {
      // The PDS rejects the initial token, then redirects the retry
      const { session, fetch, delStored } = createSession((request) =>
        request.headers.get('authorization') === 'DPoP a1'
          ? invalidTokenResponse()
          : redirectedResponse('https://cdn.test/blob', invalidTokenResponse()),
      )

      const response = await session.fetchHandler('/xrpc/io.example.test', {})

      expect(response.status).toEqual(401)
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(delStored).not.toHaveBeenCalled()
    })

    it('deletes the session when the PDS rejects the refreshed token', async () => {
      const { session, delStored } = createSession(() => invalidTokenResponse())

      const response = await session.fetchHandler('/xrpc/io.example.test', {})

      expect(response.status).toEqual(401)
      expect(delStored).toHaveBeenCalledOnce()
    })

    it('does not send the refreshed token to a previous PDS', async () => {
      const { session, getSession, delStored, lastRequest } = createSession(
        () => invalidTokenResponse(),
        { fresh: tokenSet('a2', 'https://new-pds.test') },
      )

      // @ts-expect-error a caller can bypass the type
      await session.fetchHandler(`${PDS}/xrpc/io.example.test`, {})

      expect(getSession).toHaveBeenLastCalledWith(DID, true)
      expect(lastRequest().url).toEqual(`${PDS}/xrpc/io.example.test`)
      expect(lastRequest().headers.has('authorization')).toEqual(false)
      expect(lastRequest().headers.has('dpop')).toEqual(false)
      expect(delStored).not.toHaveBeenCalled()
    })
  })
})
