import { describe, expect, it } from 'vitest'
import {
  CLIENT_ID,
  DEVICE,
  clientMetadata,
  parameters,
  requestObject,
  setupProvider,
} from '../tests/_util.js'
import { AuthorizationError } from './errors/authorization-error.js'
import { InvalidRequestError } from './errors/invalid-request-error.js'
import { RateLimitExceededError } from './errors/rate-limit-exceeded-error.js'
import { clientIpKey } from './oauth-provider.js'

function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => expect.fail('Expected the promise to reject'),
    (err: unknown) => err,
  )
}

describe('OAuthProvider.authorize()', () => {
  describe('when PAR is required (default)', () => {
    it('advertises PAR as required', async () => {
      const { provider } = await setupProvider()

      expect(provider.metadata.require_pushed_authorization_requests).toBe(true)
    })

    it.each([
      ['plain parameters', parameters],
      ['a request object', requestObject],
    ])(
      'refuses authorization requests passed as %s, without redirecting',
      async (_, query) => {
        const { provider, requests, authorizationRequestsConsumed } =
          await setupProvider()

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
    it.each([
      ['is otherwise valid', {}],
      ['carries an undeclared scope', { scope: 'atproto transition:generic' }],
      ['carries an unsupported parameter', { nonce: 'nonce' }],
    ])(
      'never redirects to a redirect_uri that is not registered, when the request %s',
      async (_, overrides) => {
        const { provider, requests } = await setupProvider({ metadata })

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
      const { provider, requests } = await setupProvider({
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
