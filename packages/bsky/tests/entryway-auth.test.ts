import assert from 'node:assert'
import * as ui8 from 'uint8arrays'
import { describe, expect, vi } from 'vitest'
import { AtUri } from '@atproto/api'
import { MINUTE } from '@atproto/common'
import * as crypto from '@atproto/crypto'
import { usersSeed } from '@atproto/dev-env'
import { JwkError, type JwsKey } from '@atproto/jwk'
import { importKey } from '@atproto/jwk-node'
import { networkTestWithSeed } from './_fixtures.js'

const derivePrivKey = async (
  keypair: crypto.ExportableKeypair,
): Promise<JwsKey> =>
  importKey({ format: 'secp256k1-private', key: await keypair.export() })

const createAccessToken = (
  key: JwsKey,
  claims: { sub: string; scope?: string; aud?: string; exp?: number },
) => {
  const iat = Math.floor(Date.now() / 1000)
  return key.createJwt(
    {
      typ: 'at+jwt', // https://www.rfc-editor.org/rfc/rfc9068.html
      alg: 'ES256K',
    },
    {
      scope: 'com.atproto.access',
      aud: 'did:web:fake.server.bsky.network',
      iat,
      exp: iat + 60 * 60,
      ...claims,
    },
  )
}

const it = networkTestWithSeed(async (sc) => {
  await usersSeed(sc)
  await sc.follow(sc.dids.alice, sc.dids.bob)
})
  .extend('keypair', { scope: 'file' }, () =>
    crypto.Secp256k1Keypair.create({ exportable: true }),
  )
  .extend('networkOptions', { scope: 'file' }, ({ keypair }) => {
    const entrywayJwtPublicKeyHex = ui8.toString(
      keypair.publicKeyBytes(),
      'hex',
    )
    return {
      bsky: {
        entrywayJwtPublicKeyHex,
      },
    }
  })
  .extend('jwtPrivKey', { scope: 'file' }, ({ keypair }) =>
    derivePrivKey(keypair),
  )

// @NOTE temporary measure, see note on entrywaySession in bsky/src/auth/verifier.ts
describe('entryway auth', () => {
  it.beforeEach(({ network }) => network.processAll())

  it('works', async ({ network, sc, jwtPrivKey }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const token = await createAccessToken(jwtPrivKey, { sub: alice })
    const res = await agent.app.bsky.actor.getProfile(
      { actor: sc.dids.bob },
      { headers: { authorization: `Bearer ${token}` } },
    )
    expect(res.data.did).toEqual(sc.dids.bob)
    // ensure this request is personalized for alice
    const followingUri = res.data.viewer?.following
    assert(followingUri)
    const parsed = new AtUri(followingUri)
    expect(parsed.hostname).toEqual(alice)
  })

  it('does not work on bad scopes', async ({ network, sc, jwtPrivKey }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const token = await createAccessToken(jwtPrivKey, {
      sub: alice,
      scope: 'com.atproto.refresh',
    })
    const attempt = agent.app.bsky.actor.getProfile(
      { actor: sc.dids.bob },
      { headers: { authorization: `Bearer ${token}` } },
    )
    await expect(attempt).rejects.toThrow('Bad token scope')
  })

  it('does not work on expired tokens', async ({ network, sc, jwtPrivKey }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const time = Math.floor((Date.now() - 5 * MINUTE) / 1000)
    const token = await createAccessToken(jwtPrivKey, {
      sub: alice,
      exp: time,
    })
    const attempt = agent.app.bsky.actor.getProfile(
      { actor: sc.dids.bob },
      { headers: { authorization: `Bearer ${token}` } },
    )
    await expect(attempt).rejects.toThrow('Token has expired')
  })

  it('does not work on bad auds', async ({ network, sc, jwtPrivKey }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const token = await createAccessToken(jwtPrivKey, {
      sub: alice,
      aud: 'did:web:my.personal.pds.com',
    })
    const attempt = agent.app.bsky.actor.getProfile(
      { actor: sc.dids.bob },
      { headers: { authorization: `Bearer ${token}` } },
    )
    await expect(attempt).rejects.toThrow('Bad token aud')
  })

  it('does not work with bad signatures', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const fakeKey = await crypto.Secp256k1Keypair.create({ exportable: true })
    const fakeJwtKey = await derivePrivKey(fakeKey)
    const token = await createAccessToken(fakeJwtKey, {
      sub: alice,
      aud: 'did:web:my.personal.pds.com',
    })
    const attempt = agent.app.bsky.actor.getProfile(
      { actor: sc.dids.bob },
      { headers: { authorization: `Bearer ${token}` } },
    )
    await expect(attempt).rejects.toThrow('Token could not be verified')
  })

  it('answers 500 to a fault of the entryway key', async ({
    network,
    sc,
    jwtPrivKey,
  }) => {
    const { alice, bob } = sc.dids
    const key = network.bsky.ctx.authVerifier['entrywayJwtPublicKey']
    assert(key)
    using _ = vi
      .spyOn(key, 'verifyJwt')
      .mockRejectedValue(new JwkError('Unable to verify the signature'))
    const token = await createAccessToken(jwtPrivKey, { sub: alice })
    const res = await fetch(
      `${network.bsky.url}/xrpc/app.bsky.actor.getProfile?actor=${bob}`,
      { headers: { authorization: `Bearer ${token}` } },
    )
    expect(res.status).toBe(500)
  })

  it('does not work on flexible aud routes', async ({
    network,
    sc,
    jwtPrivKey,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const token = await createAccessToken(jwtPrivKey, { sub: alice })
    const feedUri = AtUri.make(alice, 'app.bsky.feed.generator', 'fake-feed')
    const attempt = agent.app.bsky.feed.getFeed(
      { feed: feedUri.toString() },
      { headers: { authorization: `Bearer ${token}` } },
    )
    await expect(attempt).rejects.toThrow('Malformed token')
  })
})
