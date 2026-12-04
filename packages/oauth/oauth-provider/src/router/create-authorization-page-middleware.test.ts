import { once } from 'node:events'
import { type Server, createServer, request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { parameters, requestObject, setupProvider } from '../../tests/_util.js'
import { asHandler } from '../lib/http/middleware.js'
import { type OAuthProvider, clientIpKey } from '../oauth-provider.js'
import { createAuthorizationPageMiddleware } from './create-authorization-page-middleware.js'

const IOS_USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'

async function listen(provider: OAuthProvider): Promise<Server> {
  const server = createServer(
    asHandler(createAuthorizationPageMiddleware(provider, {})),
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server
}

/**
 * Navigates to the authorization endpoint the way the last step of the cookie
 * test does, from an iOS browser that persisted neither the test cookie nor any
 * device session.
 */
function failCookieTest(
  server: Server,
  query: object,
): Promise<{ status: number; location?: string }> {
  const search = new URLSearchParams([
    ...Object.entries(query).map(([k, v]): [string, string] => [k, String(v)]),
    ['redirect-test', '2'],
  ])

  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port: (server.address() as AddressInfo).port,
        method: 'GET',
        path: `/oauth/authorize?${search}`,
        headers: {
          'user-agent': IOS_USER_AGENT,
          'sec-fetch-site': 'none',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'document',
        },
      },
      (res) => {
        res.resume()
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            location: res.headers.location,
          }),
        )
      },
    )
    req.on('error', reject)
    req.end()
  })
}

describe('GET /oauth/authorize, when the cookie test fails', () => {
  describe('when PAR is required (default)', () => {
    it.each([
      ['plain parameters', parameters],
      ['a request object', requestObject],
    ])(
      'refuses authorization requests passed as %s, without redirecting',
      async (_, query) => {
        const { provider, authorizationRequestsConsumed } =
          await setupProvider()
        await using server = await listen(provider)

        const res = await failCookieTest(server, query)

        expect(res).toEqual({ status: 400, location: undefined })
        expect(authorizationRequestsConsumed()).toHaveLength(0)
      },
    )
  })

  describe('when PAR is not required', () => {
    const metadata = { require_pushed_authorization_requests: false }

    it('redirects authorization requests passed by value to their redirect_uri, rate limiting them', async () => {
      const { provider, authorizationRequestsConsumed } = await setupProvider({
        metadata,
      })
      await using server = await listen(provider)

      const res = await failCookieTest(server, parameters)

      expect(res.status).toBe(303)
      const location = new URL(res.location!)
      expect(`${location.origin}${location.pathname}`).toBe(
        parameters.redirect_uri,
      )
      expect(location.searchParams.get('error_description')).toBe(
        'ERR_COOKIES_UNSUPPORTED',
      )
      expect(authorizationRequestsConsumed()).toHaveLength(1)
    })

    it('never redirects to a redirect_uri that is not registered', async () => {
      const { provider } = await setupProvider({ metadata })
      await using server = await listen(provider)

      const res = await failCookieTest(server, {
        ...parameters,
        redirect_uri: 'https://attacker.example/cb',
      })

      expect(res).toEqual({ status: 400, location: undefined })
    })

    it('refuses authorization requests passed by value past the rate limit, without redirecting', async () => {
      const { provider } = await setupProvider({
        metadata,
        policies: {
          'authorization-request': {
            block: [{ key: clientIpKey, points: 1, durationMs: 1000 }],
          },
        },
      })
      await using server = await listen(provider)

      expect((await failCookieTest(server, parameters)).status).toBe(303)
      expect(await failCookieTest(server, parameters)).toEqual({
        status: 429,
        location: undefined,
      })
    })
  })
})
