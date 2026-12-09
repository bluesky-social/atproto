import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it, test, vi } from 'vitest'
import { JwkError, Keyset } from '@atproto/jwk'
import { generateKey } from '@atproto/jwk-node'
import {
  CLIENT_ID,
  ISSUER,
  parameters,
  requestObject,
  setupProvider,
} from '../_provider.test.js'
import { asHandler } from '../lib/http/middleware.js'
import { type OAuthProvider, clientIpKey } from '../oauth-provider.js'
import { createAuthorizationPageMiddleware } from './create-authorization-page-middleware.js'

const IOS_USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'

/**
 * Serves the authorization page of `provider`, for as long as the returned
 * object is not disposed.
 */
async function startAuthorizationPage(provider: OAuthProvider) {
  await using stack = new AsyncDisposableStack()
  const server = stack.use(
    createServer(asHandler(createAuthorizationPageMiddleware(provider, {}))),
  )
  await once(server.listen(0, '127.0.0.1'), 'listening')

  /**
   * Navigates to the authorization endpoint the way the last step of the
   * cookie test does, from an iOS browser that persisted neither the test
   * cookie nor any device session.
   *
   * @note node:http rather than fetch(): Sec-Fetch-* are forbidden header
   * names.
   */
  const failCookieTest = (query: object) =>
    new Promise<{ status: number; location?: string }>((resolve, reject) => {
      const search = new URLSearchParams([
        ...Object.entries(query).map(([k, v]): [string, string] => [
          k,
          String(v),
        ]),
        ['redirect-test', '2'],
      ])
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

  const resources = stack.move()
  return {
    failCookieTest,
    [Symbol.asyncDispose]: () => resources.disposeAsync(),
  }
}

describe(createAuthorizationPageMiddleware, () => {
  describe('when the cookie test fails and PAR is required (default)', () => {
    test.each([
      { note: 'plain parameters', query: parameters },
      { note: 'a request object', query: requestObject },
    ])(
      'refuses authorization requests passed as $note, without redirecting',
      async ({ query }) => {
        const { provider, authorizationRequestsConsumed } =
          await setupProvider()
        await using page = await startAuthorizationPage(provider)

        const res = await page.failCookieTest(query)

        expect(res).toEqual({ status: 400, location: undefined })
        expect(authorizationRequestsConsumed()).toHaveLength(0)
      },
    )
  })

  describe('when the cookie test fails and PAR is not required', () => {
    const metadata = { require_pushed_authorization_requests: false }

    it('redirects authorization requests passed by value to their redirect_uri, rate limiting them', async () => {
      const { provider, authorizationRequestsConsumed } = await setupProvider({
        metadata,
      })
      await using page = await startAuthorizationPage(provider)

      const res = await page.failCookieTest(parameters)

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
      await using page = await startAuthorizationPage(provider)

      const res = await page.failCookieTest({
        ...parameters,
        redirect_uri: 'https://attacker.example/cb',
      })

      expect(res).toEqual({ status: 400, location: undefined })
    })

    describe('passed as a request object', () => {
      async function setupJar() {
        const key = await generateKey(['ES256'], { kid: 'key-1' })
        const setup = await setupProvider({
          metadata,
          client: { jwks: new Keyset([key]).toJSON() },
        })
        const createRequestObject = (signer = key) =>
          signer.createJwt(
            { alg: 'ES256', typ: 'oauth-authz-req+jwt' },
            {
              ...parameters,
              iss: CLIENT_ID,
              aud: ISSUER,
              jti: randomUUID(),
              iat: Math.floor(Date.now() / 1e3),
            },
          )
        return { ...setup, createRequestObject }
      }

      it('redirects a valid request object to its redirect_uri', async () => {
        const { provider, createRequestObject } = await setupJar()
        await using page = await startAuthorizationPage(provider)

        const res = await page.failCookieTest({
          client_id: CLIENT_ID,
          request: await createRequestObject(),
        })

        expect(res.status).toBe(303)
      })

      it('refuses a request object with an invalid signature (400), without redirecting', async () => {
        const { provider, createRequestObject } = await setupJar()
        await using page = await startAuthorizationPage(provider)
        const other = await generateKey(['ES256'], { kid: 'key-1' })

        const res = await page.failCookieTest({
          client_id: CLIENT_ID,
          request: await createRequestObject(other),
        })

        expect(res).toEqual({ status: 400, location: undefined })
      })

      it('answers 500 to an internal fault, without redirecting', async () => {
        const { provider, client, createRequestObject } = await setupJar()
        await using page = await startAuthorizationPage(provider)
        using _ = vi
          .spyOn(client, 'decodeRequestObject')
          .mockRejectedValue(new JwkError('Unable to compute the digest'))

        const res = await page.failCookieTest({
          client_id: CLIENT_ID,
          request: await createRequestObject(),
        })

        expect(res).toEqual({ status: 500, location: undefined })
      })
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
      await using page = await startAuthorizationPage(provider)

      expect((await page.failCookieTest(parameters)).status).toBe(303)
      expect(await page.failCookieTest(parameters)).toEqual({
        status: 429,
        location: undefined,
      })
    })
  })
})
