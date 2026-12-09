import { describe, expect } from 'vitest'
import type { AppBskyActorDefs, AppBskyFeedDefs } from '@atproto/api'
import { importKey } from '@atproto/jwk-node'
import { networkTestWithSeed } from '../_fixtures.js'
import { mixKnownFollowersSeed } from '../seed/known-followers.js'

const chatSecret = 'chat-secret-for-internal-views-tests'

const chatKey = importKey({
  format: 'raw-secret',
  key: Buffer.from(chatSecret, 'utf8'),
  alg: 'HS256',
})

const internalHeaders = async (lxm: string, sub?: string) => {
  const token = await chatKey.createJwt(
    { alg: 'HS256', typ: 'internal+jwt' },
    {
      iss: 'chat',
      aud: 'bsky',
      lxm,
      sub,
      exp: Math.floor(Date.now() / 1000) + 60,
    },
  )
  return { authorization: `Bearer ${token}` }
}

const it = networkTestWithSeed(async (sc) => {
  const pdsAgent = sc.network.pds.getAgent()

  await mixKnownFollowersSeed(sc)

  const dids = sc.dids

  /*
   * Mix of blocks and non, mirroring the known-followers test setup so the
   * social proof results exercise block filtering too.
   */
  await pdsAgent.api.app.bsky.graph.block.create(
    { repo: dids.mix_view },
    { createdAt: new Date().toISOString(), subject: dids.mix_fp_block_res },
    sc.getHeaders(dids.mix_view),
  )
  await pdsAgent.api.app.bsky.graph.block.create(
    { repo: dids.mix_sub_1 },
    { createdAt: new Date().toISOString(), subject: dids.mix_sp_block_res },
    sc.getHeaders(dids.mix_sub_1),
  )

  // Seed a profile record so we can assert the takedown response carries
  // the full profile (displayName), not just a bare actor stub.
  await sc.createProfile(dids.mix_sub_2, 'Taken Down', 'bio')
})
  .extend(
    'networkOptions',
    { scope: 'file' },
    {
      bsky: { internalServiceSecrets: { chat: chatSecret } },
    },
  )
  .extend('getProfiles', { scope: 'file' }, ({ network }) => {
    return async (
      params: {
        dids: string[]
        socialProof?: string[]
        includeTakedowns?: boolean
      },
      opts: { viewer?: string; headers?: Record<string, string> } = {},
    ) => {
      const search = new URLSearchParams()
      params.dids.forEach((did) => search.append('dids', did))
      params.socialProof?.forEach((did) => search.append('socialProof', did))
      if (params.includeTakedowns) search.append('includeTakedowns', 'true')
      const headers =
        opts.headers ??
        (await internalHeaders('internal.bsky.actor.getProfiles', opts.viewer))
      const res = await fetch(
        `${network.bsky.url}/xrpc/internal.bsky.actor.getProfiles?${search.toString()}`,
        { headers },
      )
      return {
        status: res.status,
        body: (await res.json()) as {
          profiles: AppBskyActorDefs.ProfileViewDetailed[]
        },
      }
    }
  })

describe('internal views', () => {
  it.beforeEach(({ network }) => network.processAll())

  describe('getProfiles', () => {
    it('requires internal auth, rejecting standard user auth and the admin password', async ({
      network,
      sc,
      getProfiles,
    }) => {
      const { dids } = sc
      const userHeaders = await network.serviceHeaders(
        dids.mix_view,
        'internal.bsky.actor.getProfiles',
      )
      const user = await getProfiles(
        { dids: [dids.mix_sub_1] },
        { headers: userHeaders },
      )
      expect(user.status).toBe(401)
      const admin = await getProfiles(
        { dids: [dids.mix_sub_1] },
        { headers: network.bsky.adminAuthHeaders() },
      )
      expect(admin.status).toBe(401)
    })

    it('returns all profiles, with social proof only for the requested subset', async ({
      sc,
      getProfiles,
    }) => {
      const { dids } = sc
      const { status, body } = await getProfiles(
        {
          dids: [dids.mix_sub_1, dids.mix_sub_2, dids.mix_sub_3],
          socialProof: [dids.mix_sub_1],
        },
        { viewer: dids.mix_view },
      )
      expect(status).toBe(200)
      expect(body.profiles).toHaveLength(3)

      const [sub_1, sub_2, sub_3] = body.profiles
      expect(sub_1.viewer?.knownFollowers?.count).toBe(3)
      expect(sub_1.viewer?.knownFollowers?.followers).toHaveLength(1)
      expect(sub_2.viewer?.knownFollowers).toBeUndefined()
      expect(sub_3.viewer?.knownFollowers).toBeUndefined()
    })

    it('ignores socialProof dids that are not in dids', async ({
      sc,
      getProfiles,
    }) => {
      const { dids } = sc
      const { status, body } = await getProfiles(
        {
          dids: [dids.mix_sub_1],
          socialProof: [dids.mix_sub_1, dids.mix_sub_2],
        },
        { viewer: dids.mix_view },
      )
      expect(status).toBe(200)
      expect(body.profiles).toHaveLength(1)
      expect(body.profiles[0].did).toBe(dids.mix_sub_1)
      expect(body.profiles[0].viewer?.knownFollowers?.count).toBe(3)
    })

    it('returns no social proof when socialProof is omitted', async ({
      sc,
      getProfiles,
    }) => {
      const { dids } = sc
      const { status, body } = await getProfiles(
        { dids: [dids.mix_sub_1, dids.mix_sub_2] },
        { viewer: dids.mix_view },
      )
      expect(status).toBe(200)
      expect(body.profiles).toHaveLength(2)
      for (const profile of body.profiles) {
        expect(profile.viewer?.knownFollowers).toBeUndefined()
      }
    })

    it('returns no viewer state when the token has no sub', async ({
      sc,
      getProfiles,
    }) => {
      const { dids } = sc
      const { status, body } = await getProfiles({
        dids: [dids.mix_sub_1],
        socialProof: [dids.mix_sub_1],
      })
      expect(status).toBe(200)
      expect(body.profiles).toHaveLength(1)
      expect(body.profiles[0].viewer).toBeUndefined()
    })

    describe('takedowns', () => {
      it.afterEach(async ({ network, sc }) => {
        await network.bsky.ctx.dataplane.untakedownActor({
          did: sc.dids.mix_sub_2,
        })
      })

      it('omits taken-down accounts by default', async ({
        network,
        sc,
        getProfiles,
      }) => {
        const { dids } = sc
        await network.bsky.ctx.dataplane.takedownActor({ did: dids.mix_sub_2 })
        const { status, body } = await getProfiles(
          { dids: [dids.mix_sub_1, dids.mix_sub_2, dids.mix_sub_3] },
          { viewer: dids.mix_view },
        )
        expect(status).toBe(200)
        expect(body.profiles).toHaveLength(2)
        expect(body.profiles.map((p) => p.did)).not.toContain(dids.mix_sub_2)
      })

      it('includes taken-down accounts when includeTakedowns is set', async ({
        network,
        sc,
        getProfiles,
      }) => {
        const { dids } = sc
        await network.bsky.ctx.dataplane.takedownActor({ did: dids.mix_sub_2 })
        const { status, body } = await getProfiles(
          {
            dids: [dids.mix_sub_1, dids.mix_sub_2, dids.mix_sub_3],
            includeTakedowns: true,
          },
          { viewer: dids.mix_view },
        )
        expect(status).toBe(200)
        expect(body.profiles).toHaveLength(3)
        const takendown = body.profiles.find((p) => p.did === dids.mix_sub_2)
        expect(takendown).toBeDefined()
        // The taken-down profile is fully hydrated, not a stub: real handle
        // and the profile record's displayName both come back.
        expect(takendown?.handle).not.toBe('handle.invalid')
        expect(takendown?.displayName).toBe('Taken Down')
      })
    })
  })

  describe('getPosts', () => {
    it('returns the requested posts', async ({ network, sc }) => {
      const { dids } = sc
      const post = await sc.post(dids.mix_view, 'hello')
      await network.processAll()
      const uri = post.ref.uriStr
      const res = await fetch(
        `${network.bsky.url}/xrpc/internal.bsky.feed.getPosts?uris=${encodeURIComponent(uri)}`,
        { headers: await internalHeaders('internal.bsky.feed.getPosts') },
      )
      const body = (await res.json()) as { posts: AppBskyFeedDefs.PostView[] }
      expect(res.status).toBe(200)
      expect(body.posts.map((p) => p.uri)).toEqual([uri])
    })
  })
})
