import { assert, describe, expect, it, test } from 'vitest'
import type { OAuthAuthorizationRequestParameters } from '@atproto/oauth-types'
import {
  CLIENT_ID,
  DEVICE,
  clientMetadata,
  parameters,
  requestObject,
  setupProvider,
} from './_provider.test.js'
import { AuthorizationError } from './errors/authorization-error.js'
import { InvalidRequestError } from './errors/invalid-request-error.js'
import { RateLimitExceededError } from './errors/rate-limit-exceeded-error.js'
import { clientIpKey } from './oauth-provider.js'

describe('OAuthProvider.authorize()', () => {
  describe('when PAR is required (default)', () => {
    it('advertises PAR as required', async () => {
      const { provider } = await setupProvider()

      expect(provider.metadata.require_pushed_authorization_requests).toBe(true)
    })

    test.each([
      { note: 'plain parameters', query: parameters },
      { note: 'a request object', query: requestObject },
    ])(
      'refuses authorization requests passed as $note, without redirecting',
      async ({ query }) => {
        const { provider, requests, authorizationRequestsConsumed } =
          await setupProvider()

        await expect(provider.authorize(query, DEVICE)).rejects.toSatisfy(
          (err) => {
            assert(err instanceof InvalidRequestError)
            expect(err).not.toBeInstanceOf(AuthorizationError)
            expect(err.error_description).toBe(
              'Pushed authorization request required',
            )
            return true
          },
        )
        expect(requests.size).toBe(0)
        expect(authorizationRequestsConsumed()).toHaveLength(0)
      },
    )

    it('accepts pushed authorization requests', async () => {
      const { provider, pushAuthorizationRequest } = await setupProvider()

      const query = await pushAuthorizationRequest()
      const result = await provider.authorize(query, DEVICE)

      expect(result).toMatchObject({ requestUri: query.request_uri })
    })
  })

  describe('when PAR is not required', () => {
    const metadata = { require_pushed_authorization_requests: false }

    it('does not advertise PAR as required', async () => {
      const { provider } = await setupProvider({ metadata })

      expect(provider.metadata.require_pushed_authorization_requests).toBe(
        false,
      )
    })

    it('accepts authorization requests passed by value, rate limiting them', async () => {
      const { provider, requests, authorizationRequestsConsumed } =
        await setupProvider({ metadata })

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
      } = await setupProvider({ metadata })

      const query = await pushAuthorizationRequest()
      const result = await provider.authorize(query, DEVICE)

      expect(result).toMatchObject({ requestUri: query.request_uri })
      expect(authorizationRequestsConsumed()).toHaveLength(0)
    })

    // https://datatracker.ietf.org/doc/html/rfc6749#section-4.1.2.1
    test.each([
      { note: 'is otherwise valid', overrides: {} },
      {
        note: 'carries an undeclared scope',
        overrides: { scope: 'atproto transition:generic' },
      },
      {
        note: 'carries an unsupported parameter',
        overrides: { nonce: 'nonce' },
      },
    ])(
      'never redirects to a redirect_uri that is not registered, when the request $note',
      async ({ overrides }) => {
        const { provider, requests } = await setupProvider({ metadata })

        const query: OAuthAuthorizationRequestParameters = {
          ...parameters,
          ...overrides,
          redirect_uri: 'https://attacker.example/cb',
        }

        await expect(provider.authorize(query, DEVICE)).rejects.toSatisfy(
          (err) => {
            if (err instanceof AuthorizationError) {
              expect(clientMetadata.redirect_uris).toContain(
                err.parameters.redirect_uri,
              )
            }
            return true
          },
        )
        expect(requests.size).toBe(0)
      },
    )

    it('refuses authorization requests passed by value past the rate limit, without redirecting', async () => {
      const { provider, requests } = await setupProvider({
        metadata,
        policies: {
          'authorization-request': {
            block: [{ key: clientIpKey, points: 1, durationMs: 1000 }],
          },
        },
      })

      await provider.authorize(parameters, DEVICE)

      await expect(provider.authorize(parameters, DEVICE)).rejects.toSatisfy(
        (err) => {
          assert(err instanceof RateLimitExceededError)
          expect(err).not.toBeInstanceOf(AuthorizationError)
          return true
        },
      )
      expect(requests.size).toBe(1)
    })
  })
})
