import { describe, expect, expectTypeOf, it, test } from 'vitest'
import { P256Keypair } from '@atproto/crypto'
import { type JwsAlgorithm, Keyset, type SignedJwt } from '@atproto/jwk'
import { generateKey, getSupportedAlgorithms } from '@atproto/jwk-webcrypto'
import type { OAuthClient } from '@atproto/oauth-client'
import { verifySpaceToken } from '@atproto/space'
import {
  clientAttestationProviderFor,
  clientAttestationProviderForOAuthClient,
} from './client-attestation-provider.js'

const CLIENT_ID = 'https://app.example.com/client-metadata.json'
const SPACE_HOST = 'did:example:space#atproto_pds'

const verifyWith = (keyset: Keyset, jwt: string) =>
  keyset.verifyJwt(jwt as SignedJwt, {
    audience: SPACE_HOST,
    issuer: CLIENT_ID,
    typ: 'atproto-client-attestation+jwt',
  })

describe(clientAttestationProviderFor, () => {
  it('signs with an OAuth client keyset', async () => {
    const keyset = new Keyset([await generateKey(['ES256'], { kid: 'key-1' })])
    const provide = clientAttestationProviderFor(CLIENT_ID, keyset)

    const { protectedHeader } = await verifyWith(
      keyset,
      await provide(SPACE_HOST),
    )
    expect(protectedHeader).toMatchObject({ alg: 'ES256', kid: 'key-1' })
  })

  it('passes kid and expiresInSec to the signer', async () => {
    const keyset = new Keyset([
      await generateKey(['ES256'], { kid: 'key-1' }),
      await generateKey(['ES256'], { kid: 'key-2' }),
    ])
    const provide = clientAttestationProviderFor(CLIENT_ID, keyset, {
      kid: 'key-2',
      expiresInSec: 30,
    })

    const { key, payload } = await verifyWith(keyset, await provide(SPACE_HOST))
    expect(key.kid).toBe('key-2')
    expect(payload.exp! - payload.iat!).toBe(30)
  })

  it('signs with the alg option', async () => {
    const keyset = new Keyset([
      await generateKey(['ES256'], { kid: 'key-1' }),
      await generateKey(['ES384'], { kid: 'key-2' }),
    ])
    const provide = clientAttestationProviderFor(CLIENT_ID, keyset, {
      alg: 'ES384',
    })

    const { protectedHeader } = await verifyWith(
      keyset,
      await provide(SPACE_HOST),
    )
    expect(protectedHeader).toMatchObject({ alg: 'ES384', kid: 'key-2' })
  })

  it('signs with a keypair', async () => {
    const key = await P256Keypair.create()
    const provide = clientAttestationProviderFor(CLIENT_ID, key, {
      kid: 'key-1',
    })

    const { header } = await verifySpaceToken(
      'clientAttestation',
      await provide(SPACE_HOST),
      { getSigningKey: () => key.did(), aud: SPACE_HOST },
    )
    expect(header).toMatchObject({ alg: key.jwtAlg, kid: 'key-1' })
  })

  it('signs with a keypair given its own alg', async () => {
    const key = await P256Keypair.create()
    const provide = clientAttestationProviderFor(CLIENT_ID, key, {
      alg: key.jwtAlg,
    })

    const { header } = await verifySpaceToken(
      'clientAttestation',
      await provide(SPACE_HOST),
      { getSigningKey: () => key.did(), aud: SPACE_HOST },
    )
    expect(header.alg).toBe(key.jwtAlg)
  })

  it('throws for an alg the keypair does not sign with', async () => {
    const key = await P256Keypair.create()
    expect(() =>
      clientAttestationProviderFor(CLIENT_ID, key, { alg: 'ES256K' }),
    ).toThrow(new TypeError('The keypair signs with ES256, not ES256K'))
  })
})

describe(clientAttestationProviderForOAuthClient, () => {
  it('accepts an OAuthClient', () => {
    expectTypeOf<OAuthClient>().toExtend<
      Parameters<typeof clientAttestationProviderForOAuthClient>[0]
    >()
  })

  it("signs with the client's keyset, as its client_id", async () => {
    const keyset = new Keyset([await generateKey(['ES256'], { kid: 'key-1' })])
    const provide = clientAttestationProviderForOAuthClient({
      clientMetadata: { client_id: CLIENT_ID },
      keyset,
    })

    const { payload } = await verifyWith(keyset, await provide(SPACE_HOST))
    expect(payload.sub).toBe(CLIENT_ID)
  })

  // The keyset prefers the other key's alg: only the declared alg picks the
  // declared key
  test.for<{ declared: JwsAlgorithm; other: JwsAlgorithm }>([
    { declared: 'ES256', other: 'ML-DSA-44' },
    { declared: 'ES384', other: 'ES256' },
  ])(
    'signs with the declared $declared when the keyset also holds $other',
    async ({ declared, other }, { skip }) => {
      if (!getSupportedAlgorithms().includes(other)) skip()

      const keyset = new Keyset([
        await generateKey([other], { kid: 'other-key' }),
        await generateKey([declared], { kid: 'declared-key' }),
      ])
      const provide = clientAttestationProviderForOAuthClient({
        clientMetadata: {
          client_id: CLIENT_ID,
          token_endpoint_auth_signing_alg: declared,
        },
        keyset,
      })

      const { protectedHeader } = await verifyWith(
        keyset,
        await provide(SPACE_HOST),
      )
      expect(protectedHeader).toMatchObject({
        alg: declared,
        kid: 'declared-key',
      })

      const unpinned = clientAttestationProviderFor(CLIENT_ID, keyset)
      const { key } = await verifyWith(keyset, await unpinned(SPACE_HOST))
      expect(key.kid).toBe('other-key')
    },
  )

  it('signs with the alg option over the declared alg', async () => {
    const keyset = new Keyset([
      await generateKey(['ES256'], { kid: 'key-1' }),
      await generateKey(['ES384'], { kid: 'key-2' }),
    ])
    const provide = clientAttestationProviderForOAuthClient(
      {
        clientMetadata: {
          client_id: CLIENT_ID,
          token_endpoint_auth_signing_alg: 'ES256',
        },
        keyset,
      },
      { alg: 'ES384' },
    )

    const { protectedHeader } = await verifyWith(
      keyset,
      await provide(SPACE_HOST),
    )
    expect(protectedHeader).toMatchObject({ alg: 'ES384', kid: 'key-2' })
  })

  it('throws for a client without keys', () => {
    expect(() =>
      clientAttestationProviderForOAuthClient({
        clientMetadata: { client_id: CLIENT_ID },
      }),
    ).toThrow(new TypeError('A client without keys cannot attest'))
  })
})
