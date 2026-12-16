import { describe, expect } from 'vitest'
import { ids } from '@atproto/api'
import { type Keypair, Secp256k1Keypair } from '@atproto/crypto'
import { type TestNetwork, createOzoneDid } from '@atproto/dev-env'
import { createServiceJwt } from '@atproto/xrpc-server'
import { usersTest } from './_fixtures.js'

const it = usersTest

const getSubjectStatus = (
  network: TestNetwork,
  did: string,
  headers: Record<string, string>,
) =>
  network.bsky
    .getAgent()
    .api.com.atproto.admin.getSubjectStatus({ did }, { headers })

const bearer = (jwt: string) => ({ authorization: `Bearer ${jwt}` })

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
    const labelKey = await Secp256k1Keypair.create()
    const labeler = await createOzoneDid(network.plc.url, labelKey)
    await sc.follow(sc.dids.bob, labeler)
    await network.processAll()

    const jwt = await createServiceJwt({
      iss: `${labeler}#atproto_labeler`,
      aud: network.bsky.ctx.cfg.serverDid,
      lxm: ids.AppBskyActorGetProfile,
      keypair: labelKey,
    })
    const { data } = await agent.api.app.bsky.actor.getProfile(
      { actor: sc.dids.bob },
      { headers: { authorization: `Bearer ${jwt}` } },
    )
    expect(data.viewer?.followedBy).toBeDefined()
  })

  it('rejects the mod service on standard auth', async ({ network }) => {
    const agent = network.bsky.getAgent()
    const { headers } = await network.ozone.ctx.appviewAuth(
      ids.AppBskyNotificationGetUnreadCount,
    )
    await expect(
      agent.api.app.bsky.notification.getUnreadCount({}, { headers }),
    ).rejects.toMatchObject({ status: 401, error: 'UntrustedIss' })
  })

  it('rejects a did#atproto_labeler service JWT without lxm', async ({
    network,
  }) => {
    const agent = network.bsky.getAgent()
    const labelKey = await Secp256k1Keypair.create()
    const labeler = await createOzoneDid(network.plc.url, labelKey)
    const jwt = await createServiceJwt({
      iss: `${labeler}#atproto_labeler`,
      aud: network.bsky.ctx.cfg.serverDid,
      lxm: null,
      keypair: labelKey,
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

  describe('modService', () => {
    const lxm = ids.ComAtprotoAdminGetSubjectStatus

    it('accepts Ozone with the atproto_label key', async ({ network, sc }) => {
      const { data } = await getSubjectStatus(
        network,
        sc.dids.bob,
        await network.modServiceHeaders(lxm),
      )
      expect(data.subject).toMatchObject({ did: sc.dids.bob })
    })

    it('rejects Ozone with the atproto key', async ({ network, sc }) => {
      const headers = await network.serviceHeaders(
        network.bsky.ctx.cfg.modServiceDid,
        lxm,
      )
      await expect(
        getSubjectStatus(network, sc.dids.bob, headers),
      ).rejects.toMatchObject({ status: 401, error: 'UntrustedIss' })
    })

    it('rejects another labeler', async ({ network, sc }) => {
      const labelKey = await Secp256k1Keypair.create()
      const labeler = await createOzoneDid(network.plc.url, labelKey)
      const jwt = await createServiceJwt({
        iss: `${labeler}#atproto_labeler`,
        aud: network.bsky.ctx.cfg.serverDid,
        lxm,
        keypair: labelKey,
      })
      await expect(
        getSubjectStatus(network, sc.dids.bob, bearer(jwt)),
      ).rejects.toMatchObject({ status: 401, error: 'UntrustedIss' })
    })

    it('rejects a user', async ({ network, sc }) => {
      const headers = await network.serviceHeaders(sc.dids.alice, lxm)
      await expect(
        getSubjectStatus(network, sc.dids.bob, headers),
      ).rejects.toMatchObject({ status: 401, error: 'UntrustedIss' })
    })

    it('rejects a bad signature', async ({ network, sc }) => {
      const jwt = await createServiceJwt({
        iss: `${network.bsky.ctx.cfg.modServiceDid}#atproto_labeler`,
        aud: network.bsky.ctx.cfg.serverDid,
        lxm,
        keypair: await Secp256k1Keypair.create(),
      })
      await expect(
        getSubjectStatus(network, sc.dids.bob, bearer(jwt)),
      ).rejects.toThrow('jwt signature does not match jwt issuer')
    })

    it('rejects a bad aud', async ({ network, sc }) => {
      const jwt = await createServiceJwt({
        iss: `${network.bsky.ctx.cfg.modServiceDid}#atproto_labeler`,
        aud: sc.dids.alice,
        lxm,
        keypair: network.ozone.ctx.signingKey,
      })
      await expect(
        getSubjectStatus(network, sc.dids.bob, bearer(jwt)),
      ).rejects.toThrow('jwt audience does not match service did')
    })
  })
})
