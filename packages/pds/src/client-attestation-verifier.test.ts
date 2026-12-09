import { describe, expect, test, vi } from 'vitest'
import type { JwsKey } from '@atproto/jwk'
import { generateKey } from '@atproto/jwk-node'
import { ReplayManager } from '@atproto/oauth-provider/verifier'
import { CLOCK_SKEW_SEC, buildClientAttestation } from '@atproto/space'
import { ClientAttestationVerifier } from './client-attestation-verifier.js'

const CLIENT_ID = 'https://app.example.com/client-metadata.json'
const JWKS_URI = 'https://app.example.com/jwks.json'
const SPACE_HOST = 'did:plc:authority#atproto_pds'

const metadata = (keys: { jwks?: unknown; jwks_uri?: string } = {}) => ({
  client_id: CLIENT_ID,
  client_name: 'Example App',
  redirect_uris: ['https://app.example.com/cb'],
  response_types: ['code'],
  grant_types: ['authorization_code'],
  scope: 'atproto',
  application_type: 'web',
  token_endpoint_auth_method: 'private_key_jwt',
  dpop_bound_access_tokens: true,
  ...keys,
})

/**
 * A verifier whose fetch serves `routes` by URL, with its own replay store,
 * which records until when (epoch ms) it keeps each nonce.
 */
const verifierFor = (
  routes: Record<string, unknown>,
  keptUntil = new Map<string, number>(),
) => {
  const fetch = async (input: Request) => {
    const body = routes[input.url]
    return body
      ? Response.json(body)
      : new Response('not found', { status: 404 })
  }
  const replayManager = new ReplayManager({
    unique: (namespace, nonce, timeFrame) => {
      const key = `${namespace}:${nonce}`
      if ((keptUntil.get(key) ?? -Infinity) > Date.now()) return false
      keptUntil.set(key, Date.now() + timeFrame)
      return true
    },
  })
  return new ClientAttestationVerifier(fetch as never, replayManager)
}

/** Fakes `Date` (only) at `epochMs` until disposed. */
const fakeDate = (epochMs: number): Disposable => {
  vi.useFakeTimers({ toFake: ['Date'], now: epochMs })
  return { [Symbol.dispose]: () => vi.useRealTimers() }
}

// An arbitrary whole second
const NOW = 1_800_000_000

const it = test
  .extend('clientKey', { scope: 'file' }, () =>
    generateKey(['ES256'], { kid: 'key-1' }),
  )
  .extend('otherKey', { scope: 'file' }, () =>
    generateKey(['ES256'], { kid: 'key-1' }),
  )
  .extend(
    'withJwks',
    { scope: 'file' },
    ({ clientKey }) =>
      (keptUntil?: Map<string, number>) =>
        verifierFor(
          { [CLIENT_ID]: metadata({ jwks: { keys: [clientKey.publicJwk] } }) },
          keptUntil,
        ),
  )
  .extend(
    'attestation',
    { scope: 'file' },
    ({ clientKey }) =>
      async (
        opts: {
          signWith?: JwsKey
          aud?: string
          expiresInSec?: number
          claims?: Record<string, unknown>
        } = {},
      ) => {
        const { header, payload } = buildClientAttestation({
          clientId: CLIENT_ID,
          aud: opts.aud ?? SPACE_HOST,
          expiresInSec: opts.expiresInSec,
        })
        return (opts.signWith ?? clientKey).createJwt(
          { alg: 'ES256', ...header },
          { ...payload, ...opts.claims },
        )
      },
  )

describe(ClientAttestationVerifier, () => {
  const invalid = (message: string | RegExp) => ({
    error: 'InvalidClientAttestation',
    message: expect.stringMatching(message),
  })

  it('accepts an attestation signed by a key in the client jwks', async ({
    withJwks,
    attestation,
  }) => {
    await expect(
      withJwks().verify(await attestation(), SPACE_HOST),
    ).resolves.toBe(CLIENT_ID)
  })

  it('accepts an attestation signed by a key at the client jwks_uri', async ({
    clientKey,
    attestation,
  }) => {
    const verifier = verifierFor({
      [CLIENT_ID]: metadata({ jwks_uri: JWKS_URI }),
      [JWKS_URI]: { keys: [clientKey.publicJwk] },
    })
    await expect(
      verifier.verify(await attestation(), SPACE_HOST),
    ).resolves.toBe(CLIENT_ID)
  })

  it('refuses a replayed attestation', async ({ withJwks, attestation }) => {
    const verifier = withJwks()
    const replayed = await attestation()

    await expect(verifier.verify(replayed, SPACE_HOST)).resolves.toBe(CLIENT_ID)
    await expect(verifier.verify(replayed, SPACE_HOST)).rejects.toMatchObject(
      invalid('already been used'),
    )
    await expect(
      verifier.verify(await attestation(), SPACE_HOST),
    ).resolves.toBe(CLIENT_ID)
  })

  it.for([
    { note: 'no jti', claims: { jti: undefined } },
    { note: 'iss and sub disagree', claims: { sub: 'https://other.example' } },
  ])(
    'refuses a malformed attestation: $note',
    async ({ claims }, { withJwks, attestation }) => {
      await expect(
        withJwks().verify(await attestation({ claims }), SPACE_HOST),
      ).rejects.toMatchObject(invalid('Malformed client attestation'))
    },
  )

  it('refuses an attestation signed by a key the client does not publish', async ({
    otherKey,
    withJwks,
    attestation,
  }) => {
    await expect(
      withJwks().verify(await attestation({ signWith: otherKey }), SPACE_HOST),
    ).rejects.toMatchObject(invalid('Invalid client attestation'))
  })

  it('refuses an attestation addressed to another space host', async ({
    withJwks,
    attestation,
  }) => {
    const aud = 'did:plc:elsewhere#atproto_pds'
    await expect(
      withJwks().verify(await attestation({ aud }), SPACE_HOST),
    ).rejects.toMatchObject(invalid('Invalid client attestation'))
  })

  it('refuses an expired attestation', async ({ withJwks, attestation }) => {
    await expect(
      withJwks().verify(await attestation({ expiresInSec: -120 }), SPACE_HOST),
    ).rejects.toMatchObject(invalid('Invalid client attestation'))
  })

  it('accepts a fractional "iat" from earlier in the current second', async ({
    withJwks,
    attestation,
  }) => {
    using _clock = fakeDate(NOW * 1000 + 700)
    await expect(
      withJwks().verify(
        await attestation({ claims: { iat: NOW + 0.3, exp: NOW + 60 } }),
        SPACE_HOST,
      ),
    ).resolves.toBe(CLIENT_ID)
  })

  it.for([
    { note: 'up to 5 s ahead', ahead: CLOCK_SKEW_SEC, accepted: true },
    { note: 'more than 5 s ahead', ahead: CLOCK_SKEW_SEC + 1, accepted: false },
  ])(
    'clock skew: an "iat" $note',
    async ({ ahead, accepted }, { withJwks, attestation }) => {
      using _clock = fakeDate(NOW * 1000)
      const iat = NOW + ahead
      const result = withJwks().verify(
        await attestation({ claims: { iat, exp: iat + 60 } }),
        SPACE_HOST,
      )
      if (accepted) {
        await expect(result).resolves.toBe(CLIENT_ID)
      } else {
        await expect(result).rejects.toMatchObject(
          invalid('Invalid client attestation'),
        )
      }
    },
  )

  it('refuses an attestation living longer than an hour', async ({
    withJwks,
    attestation,
  }) => {
    using _clock = fakeDate(NOW * 1000)
    await expect(
      withJwks().verify(
        await attestation({ claims: { iat: NOW, exp: NOW + 3601 } }),
        SPACE_HOST,
      ),
    ).rejects.toMatchObject(invalid('Invalid client attestation'))
  })

  it('refuses an attestation without "iat"', async ({
    withJwks,
    attestation,
  }) => {
    await expect(
      withJwks().verify(
        await attestation({ claims: { iat: undefined } }),
        SPACE_HOST,
      ),
    ).rejects.toMatchObject(invalid('Invalid client attestation'))
  })

  it('keeps the jti for as long as the attestation is accepted', async ({
    withJwks,
    attestation,
  }) => {
    using _clock = fakeDate(NOW * 1000)
    const keptUntil = new Map<string, number>()
    const exp = NOW + 59.5
    await expect(
      withJwks(keptUntil).verify(
        await attestation({ claims: { iat: NOW, exp } }),
        SPACE_HOST,
      ),
    ).resolves.toBe(CLIENT_ID)
    // Accepted while floor(exp) + clockTolerance has not been reached
    expect([...keptUntil.values()]).toEqual([
      (Math.floor(exp) + CLOCK_SKEW_SEC) * 1000,
    ])
  })

  it('refuses when the client publishes no keys', async ({ attestation }) => {
    const verifier = verifierFor({ [CLIENT_ID]: metadata() })
    await expect(
      verifier.verify(await attestation(), SPACE_HOST),
    ).rejects.toMatchObject(invalid('publishes no keys'))
  })

  it('refuses when the client metadata cannot be resolved', async ({
    attestation,
  }) => {
    await expect(
      verifierFor({}).verify(await attestation(), SPACE_HOST),
    ).rejects.toMatchObject(invalid('Could not resolve client metadata'))
  })

  it('refuses when the jwks_uri cannot be resolved', async ({
    attestation,
  }) => {
    const verifier = verifierFor({
      [CLIENT_ID]: metadata({ jwks_uri: JWKS_URI }),
    })
    await expect(
      verifier.verify(await attestation(), SPACE_HOST),
    ).rejects.toMatchObject(invalid('Could not resolve client JWKS'))
  })
})
