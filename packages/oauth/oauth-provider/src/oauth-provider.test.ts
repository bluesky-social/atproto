import { randomUUID } from 'node:crypto'
import { assert, describe, expect, it, onTestFinished, test, vi } from 'vitest'
import { JwkNotFoundError, type JwsKey, Keyset } from '@atproto/jwk'
import {
  generateKey,
  getSupportedAlgorithms,
  importKey,
} from '@atproto/jwk-node'
import {
  CLIENT_ASSERTION_TYPE_JWT_BEARER,
  type OAuthAuthorizationRequestParameters,
  type OAuthClientCredentials,
} from '@atproto/oauth-types'
import {
  CLIENT_ID,
  DEVICE,
  ISSUER,
  clientMetadata,
  parameters,
  requestObject,
  setupProvider,
} from './_provider.test.js'
import type { DpopProof } from './dpop/dpop-proof.js'
import { AuthorizationError } from './errors/authorization-error.js'
import { InvalidClientError } from './errors/invalid-client-error.js'
import { InvalidGrantError } from './errors/invalid-grant-error.js'
import { InvalidRequestError } from './errors/invalid-request-error.js'
import { RateLimitExceededError } from './errors/rate-limit-exceeded-error.js'
import { clientIpKey } from './oauth-provider.js'

const hasMlDsa = getSupportedAlgorithms().includes('ML-DSA-44')

describe('new OAuthProvider()', () => {
  it.skipIf(!hasMlDsa)(
    'refuses a keyset without a key for header-borne tokens (ML-DSA only)',
    async () => {
      const keyset = new Keyset([
        await generateKey(['ML-DSA-44'], { kid: 'pq' }),
      ])

      await expect(setupProvider({ keyset })).rejects.toBeInstanceOf(
        JwkNotFoundError,
      )
    },
  )

  it('refuses a keyset without a private key', async () => {
    const key = await generateKey(['ES256'], { kid: 'k1' })
    const keyset = new Keyset([importKey(key.publicJwk!)])

    await expect(setupProvider({ keyset })).rejects.toBeInstanceOf(
      JwkNotFoundError,
    )
  })

  it('accepts a keyset with a key for header-borne tokens', async () => {
    const keyset = new Keyset([await generateKey(['ES256'], { kid: 'k1' })])

    await expect(setupProvider({ keyset })).resolves.toBeTruthy()
  })
})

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

describe('OAuthProvider client authentication', () => {
  const now = () => Math.floor(Date.now() / 1e3)

  async function setupConfidentialClient() {
    const key = await generateKey(['ES256'], { kid: 'key-1' })
    const { provider } = await setupProvider({
      client: {
        metadata: {
          token_endpoint_auth_method: 'private_key_jwt',
          token_endpoint_auth_signing_alg: 'ES256',
          jwks: new Keyset([key]).toJSON(),
        },
      },
    })

    const authenticateClient = (assertion: string, dpopProof: DpopProof) =>
      provider['authenticateClient'](
        {
          client_id: CLIENT_ID,
          client_assertion_type: CLIENT_ASSERTION_TYPE_JWT_BEARER,
          client_assertion: assertion,
        } as OAuthClientCredentials,
        dpopProof,
      )

    return { key, provider, authenticateClient }
  }

  const createAssertion = (
    key: JwsKey,
    payload: { iat?: number; exp?: number } = {},
  ) =>
    key.createJwt(
      { alg: 'ES256' },
      {
        iss: CLIENT_ID,
        sub: CLIENT_ID,
        aud: ISSUER,
        jti: randomUUID(),
        iat: now(),
        exp: now() + 60,
        ...payload,
      },
    )

  const dpopProof = (jkt: string): DpopProof => ({
    jti: randomUUID(),
    jkt,
    htm: 'POST',
    htu: `${ISSUER}/oauth/par`,
    acceptableUntil: now() + 60,
  })

  it('refuses a DPoP proof signed with the client assertion key', async () => {
    const { key, authenticateClient } = await setupConfidentialClient()
    const assertion = await createAssertion(key)

    await expect(
      authenticateClient(
        assertion,
        dpopProof(await key.deriveJwkThumbprint('sha256')),
      ),
    ).rejects.toSatisfy((err) => {
      assert(err instanceof InvalidRequestError)
      expect(err.error_description).toBe(
        'The DPoP proof must be signed with a different key than the client assertion',
      )
      return true
    })
  })

  it('accepts a DPoP proof signed with another key', async () => {
    const { key, authenticateClient } = await setupConfidentialClient()
    const dpopKey = await generateKey(['ES256'])

    const { clientAuth } = await authenticateClient(
      await createAssertion(key),
      dpopProof(await dpopKey.deriveJwkThumbprint('sha256')),
    )

    expect(clientAuth).toMatchObject({
      method: 'private_key_jwt',
      alg: 'ES256',
      kid: 'key-1',
      jkt: await key.deriveJwkThumbprint('sha512'),
    })
  })

  it('remembers the jti of a client assertion for as long as it is accepted', async () => {
    const { key, authenticateClient } = await setupConfidentialClient()
    const dpopKey = await generateKey(['ES256'])
    const jkt = await dpopKey.deriveJwkThumbprint('sha256')

    // Fractional values: the assertion is accepted until floor(exp)
    const t = now()
    const assertion = await createAssertion(key, {
      iat: t - 0.5,
      exp: t + 30.5,
    })

    vi.useFakeTimers({ now: t * 1e3, toFake: ['Date'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })

    await expect(
      authenticateClient(assertion, dpopProof(jkt)),
    ).resolves.toBeTruthy()

    // Still accepted, and replayed
    vi.setSystemTime((t + 30) * 1e3 - 1)
    await expect(
      authenticateClient(assertion, dpopProof(jkt)),
    ).rejects.toBeInstanceOf(InvalidGrantError)

    // No longer accepted
    vi.setSystemTime((t + 30) * 1e3)
    await expect(
      authenticateClient(assertion, dpopProof(jkt)),
    ).rejects.toBeInstanceOf(InvalidClientError)
  })

  it('remembers the jti of a long-lived client assertion for as long as its "iat" is accepted', async () => {
    const { key, provider, authenticateClient } =
      await setupConfidentialClient()
    const dpopKey = await generateKey(['ES256'])
    const jkt = await dpopKey.deriveJwkThumbprint('sha256')
    const unique = vi.spyOn(provider.replayManager['replayStore'], 'unique')

    // Accepted until floor(iat) + maxTokenAge (60 s) + 1, well before "exp"
    const t = now()
    const until = t + 61
    const assertion = await createAssertion(key, { iat: t, exp: t + 300 })

    // Mid-second, so that the time frame is not a whole number of seconds
    vi.useFakeTimers({ now: t * 1e3 + 500, toFake: ['Date'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })

    await expect(
      authenticateClient(assertion, dpopProof(jkt)),
    ).resolves.toBeTruthy()
    expect(unique).toHaveBeenCalledExactlyOnceWith(
      `Auth@${CLIENT_ID}`,
      expect.any(String),
      until * 1e3 - (t * 1e3 + 500),
    )

    // Still accepted, and replayed
    vi.setSystemTime(until * 1e3 - 1)
    await expect(
      authenticateClient(assertion, dpopProof(jkt)),
    ).rejects.toBeInstanceOf(InvalidGrantError)

    // No longer accepted
    vi.setSystemTime(until * 1e3)
    await expect(
      authenticateClient(assertion, dpopProof(jkt)),
    ).rejects.toBeInstanceOf(InvalidClientError)
  })
})
