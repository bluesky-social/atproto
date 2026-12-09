import { describe, expect } from 'vitest'
import { ids } from '@atproto/api'
import { type Keypair, Secp256k1Keypair } from '@atproto/crypto'
import { createServiceJwt } from '@atproto/xrpc-server'
import { usersTest } from './_fixtures.js'

const it = usersTest

describe('auth', () => {
  it.beforeEach(({ network }) => network.processAll())

  // @TODO invalidations do not originate from appview frontends: requires identity event on the repo stream.
  it.skip('handles signing key change for service auth.', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const issuer = sc.dids.alice
    const attemptWithKey = async (keypair: Keypair) => {
      const jwt = await createServiceJwt({
        iss: issuer,
        aud: network.bsky.ctx.cfg.serverDid,
        lxm: ids.AppBskyActorGetProfile,
        keypair,
      })
      return agent.api.app.bsky.actor.getProfile(
        { actor: sc.dids.carol },
        { headers: { authorization: `Bearer ${jwt}` } },
      )
    }
    const origSigningKey = await network.pds.ctx.actorStore.keypair(issuer)
    const newSigningKey = await Secp256k1Keypair.create({ exportable: true })
    // confirm original signing key works
    await expect(attemptWithKey(origSigningKey)).resolves.toBeDefined()
    // confirm next signing key doesn't work yet
    await expect(attemptWithKey(newSigningKey)).rejects.toThrow(
      'jwt signature does not match jwt issuer',
    )
    // update to new signing key
    await network.plc
      .getClient()
      .updateAtprotoKey(
        issuer,
        network.pds.ctx.plcRotationKey,
        newSigningKey.did(),
      )
    // old signing key still works due to did doc cache
    await expect(attemptWithKey(origSigningKey)).resolves.toBeDefined()
    // new signing key works
    await expect(attemptWithKey(newSigningKey)).resolves.toBeDefined()
    // old signing key no longer works after cache is updated
    await expect(attemptWithKey(origSigningKey)).rejects.toThrow(
      'jwt signature does not match jwt issuer',
    )
  })

  it('uses the DID as the caller of a did#atproto_labeler service JWT', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const labeler = network.bsky.ctx.cfg.modServiceDid
    await sc.follow(sc.dids.bob, labeler)
    await network.processAll()

    const jwt = await createServiceJwt({
      iss: `${labeler}#atproto_labeler`,
      aud: network.bsky.ctx.cfg.serverDid,
      lxm: ids.AppBskyNotificationGetUnreadCount,
      keypair: network.ozone.ctx.signingKey,
    })
    const { data } = await agent.api.app.bsky.notification.getUnreadCount(
      {},
      { headers: { authorization: `Bearer ${jwt}` } },
    )
    expect(data.count).toBe(1)
  })

  it('rejects a did#atproto_labeler service JWT without lxm', async ({
    network,
  }) => {
    const agent = network.bsky.getAgent()
    const labeler = network.bsky.ctx.cfg.modServiceDid
    const jwt = await createServiceJwt({
      iss: `${labeler}#atproto_labeler`,
      aud: network.bsky.ctx.cfg.serverDid,
      lxm: null,
      keypair: network.ozone.ctx.signingKey,
    })
    await expect(
      agent.api.app.bsky.notification.getUnreadCount(
        {},
        { headers: { authorization: `Bearer ${jwt}` } },
      ),
    ).rejects.toThrow('missing jwt lexicon method ("lxm")')
  })

  it('uses the DID as the caller of a did#atproto service JWT', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    await sc.follow(sc.dids.alice, sc.dids.bob)
    await network.processAll()

    const jwt = await createServiceJwt({
      iss: `${alice}#atproto`,
      aud: network.bsky.ctx.cfg.serverDid,
      lxm: ids.AppBskyActorGetProfile,
      keypair: await network.pds.ctx.actorStore.keypair(alice),
    })
    const { data } = await agent.api.app.bsky.actor.getProfile(
      { actor: bob },
      { headers: { authorization: `Bearer ${jwt}` } },
    )
    expect(data.viewer?.following).toBeDefined()
  })

  it('rejects a service JWT with an unsupported service id', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const jwt = await createServiceJwt({
      iss: `${alice}#atproto_other`,
      aud: network.bsky.ctx.cfg.serverDid,
      lxm: ids.AppBskyActorGetProfile,
      keypair: await network.pds.ctx.actorStore.keypair(alice),
    })
    await expect(
      agent.api.app.bsky.actor.getProfile(
        { actor: bob },
        { headers: { authorization: `Bearer ${jwt}` } },
      ),
    ).rejects.toThrow('unsupported jwt iss service id: #atproto_other')
  })

  it('rejects a bearer token that is not a JWT', async ({ network }) => {
    const agent = network.bsky.getAgent()
    await expect(
      agent.api.app.bsky.feed.getTimeline(
        {},
        { headers: { authorization: 'Bearer something' } },
      ),
    ).rejects.toMatchObject({ status: 401, error: 'InvalidToken' })
  })

  it('rejects a bearer token whose payload is not JSON', async ({
    network,
  }) => {
    const agent = network.bsky.getAgent()
    const encode = (value: string) => Buffer.from(value).toString('base64url')
    // xrpc-server's own parser answers it with a 500: the strict Bearer peek
    // rejects it first.
    const jwt = `${encode('{"alg":"ES256K"}')}.${encode('x')}.AA`
    await expect(
      agent.api.app.bsky.feed.getTimeline(
        {},
        { headers: { authorization: `Bearer ${jwt}` } },
      ),
    ).rejects.toMatchObject({ status: 401, error: 'InvalidToken' })
  })

  it('rejects a service JWT that is not canonical base64url', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const keypair = await network.pds.ctx.actorStore.keypair(alice)
    // xrpc-server's own parser accepts padded segments: the strict Bearer
    // peek is what rejects them.
    const getProfile = async (padded: boolean) => {
      const encode = (value: object) => {
        const b64 = Buffer.from(JSON.stringify(value)).toString('base64url')
        return padded ? b64.padEnd(Math.ceil(b64.length / 4) * 4, '=') : b64
      }
      const iat = Math.floor(Date.now() / 1000)
      // `{"alg":"ES256K"}` is 16 bytes: its padded base64url ends in "=="
      const signingInput = `${encode({ alg: keypair.jwtAlg })}.${encode({
        iss: alice,
        aud: network.bsky.ctx.cfg.serverDid,
        lxm: ids.AppBskyActorGetProfile,
        iat,
        exp: iat + 60,
      })}`
      const sig = await keypair.sign(Buffer.from(signingInput))
      const jwt = `${signingInput}.${Buffer.from(sig).toString('base64url')}`
      return agent.api.app.bsky.actor.getProfile(
        { actor: bob },
        { headers: { authorization: `Bearer ${jwt}` } },
      )
    }
    await expect(getProfile(false)).resolves.toBeDefined()
    await expect(getProfile(true)).rejects.toMatchObject({
      status: 401,
      error: 'InvalidToken',
    })
  })

  it('throws if the user key is incorrect', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const { alice, bob } = sc.dids
    const bobKeypair = await network.pds.ctx.actorStore.keypair(bob)

    const jwt = await createServiceJwt({
      iss: alice,
      aud: network.bsky.ctx.cfg.serverDid,
      lxm: ids.AppBskyFeedGetTimeline,
      keypair: bobKeypair,
    })

    await expect(
      agent.api.app.bsky.actor.getProfile(
        { actor: sc.dids.carol },
        {
          headers: { authorization: `Bearer ${jwt}` },
        },
      ),
    ).rejects.toThrow()
  })
})
