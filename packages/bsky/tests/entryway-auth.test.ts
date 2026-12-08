import assert from 'node:assert'
import * as nodeCrypto from 'node:crypto'
import { secp256k1 } from '@noble/curves/secp256k1'
import * as jose from 'jose'
import * as ui8 from 'uint8arrays'
import { describe, expect } from 'vitest'
import { AtUri } from '@atproto/api'
import { MINUTE } from '@atproto/common'
import * as crypto from '@atproto/crypto'
import { usersSeed } from '@atproto/dev-env'
import { networkTestWithSeed } from './_fixtures.js'

const derivePrivKey = async (
  keypair: crypto.ExportableKeypair,
): Promise<nodeCrypto.KeyObject> => {
  const privKeyRaw = await keypair.export()
  const pubKeyRaw = secp256k1.getPublicKey(privKeyRaw, false)
  return nodeCrypto.createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'secp256k1',
      d: ui8.toString(privKeyRaw, 'base64url'),
      x: ui8.toString(pubKeyRaw.subarray(1, 33), 'base64url'),
      y: ui8.toString(pubKeyRaw.subarray(33, 65), 'base64url'),
    },
  })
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
    const signer = new jose.SignJWT({ scope: 'com.atproto.access' })
      .setSubject(alice)
      .setIssuedAt()
      .setExpirationTime('60mins')
      .setAudience('did:web:fake.server.bsky.network')
      .setProtectedHeader({
        typ: 'at+jwt', // https://www.rfc-editor.org/rfc/rfc9068.html
        alg: 'ES256K',
      })
    const token = await signer.sign(jwtPrivKey)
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
    const signer = new jose.SignJWT({ scope: 'com.atproto.refresh' })
      .setSubject(alice)
      .setIssuedAt()
      .setExpirationTime('60mins')
      .setAudience('did:web:fake.server.bsky.network')
      .setProtectedHeader({
        typ: 'at+jwt', // https://www.rfc-editor.org/rfc/rfc9068.html
        alg: 'ES256K',
      })
    const token = await signer.sign(jwtPrivKey)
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
    const signer = new jose.SignJWT({ scope: 'com.atproto.access' })
      .setSubject(alice)
      .setIssuedAt()
      .setExpirationTime(time)
      .setAudience('did:web:fake.server.bsky.network')
      .setProtectedHeader({
        typ: 'at+jwt', // https://www.rfc-editor.org/rfc/rfc9068.html
        alg: 'ES256K',
      })
    const token = await signer.sign(jwtPrivKey)
    const attempt = agent.app.bsky.actor.getProfile(
      { actor: sc.dids.bob },
      { headers: { authorization: `Bearer ${token}` } },
    )
    await expect(attempt).rejects.toThrow('Token has expired')
  })

  it('does not work on bad auds', async ({ network, sc, jwtPrivKey }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const signer = new jose.SignJWT({ scope: 'com.atproto.access' })
      .setSubject(alice)
      .setIssuedAt()
      .setExpirationTime('60mins')
      .setAudience('did:web:my.personal.pds.com')
      .setProtectedHeader({
        typ: 'at+jwt', // https://www.rfc-editor.org/rfc/rfc9068.html
        alg: 'ES256K',
      })
    const token = await signer.sign(jwtPrivKey)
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
    const signer = new jose.SignJWT({ scope: 'com.atproto.access' })
      .setSubject(alice)
      .setIssuedAt()
      .setExpirationTime('60mins')
      .setAudience('did:web:my.personal.pds.com')
      .setProtectedHeader({
        typ: 'at+jwt', // https://www.rfc-editor.org/rfc/rfc9068.html
        alg: 'ES256K',
      })
    const token = await signer.sign(fakeJwtKey)
    const attempt = agent.app.bsky.actor.getProfile(
      { actor: sc.dids.bob },
      { headers: { authorization: `Bearer ${token}` } },
    )
    await expect(attempt).rejects.toThrow('Token could not be verified')
  })

  it('does not work on flexible aud routes', async ({
    network,
    sc,
    jwtPrivKey,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice } = sc.dids
    const signer = new jose.SignJWT({ scope: 'com.atproto.access' })
      .setSubject(alice)
      .setIssuedAt()
      .setExpirationTime('60mins')
      .setAudience('did:web:fake.server.bsky.network')
      .setProtectedHeader({
        typ: 'at+jwt', // https://www.rfc-editor.org/rfc/rfc9068.html
        alg: 'ES256K',
      })
    const token = await signer.sign(jwtPrivKey)
    const feedUri = AtUri.make(alice, 'app.bsky.feed.generator', 'fake-feed')
    const attempt = agent.app.bsky.feed.getFeed(
      { feed: feedUri.toString() },
      { headers: { authorization: `Bearer ${token}` } },
    )
    await expect(attempt).rejects.toThrow('Malformed token')
  })
})
