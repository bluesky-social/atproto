import { SignJWT } from 'jose'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AppBskyActorDefs, AppBskyFeedDefs, AtpAgent } from '@atproto/api'
import { type SeedClient, TestNetwork } from '@atproto/dev-env'
import type { DidString } from '@atproto/syntax'
import { mixKnownFollowersSeed } from '../seed/known-followers.js'

const chatSecret = 'chat-secret-for-internal-views-tests'

const internalHeaders = async (lxm: string, sub?: string) => {
  const token = await new SignJWT({ iss: 'chat', aud: 'bsky', lxm, sub })
    .setProtectedHeader({ alg: 'HS256', typ: 'internal+jwt' })
    .setExpirationTime('1m')
    .sign(Buffer.from(chatSecret, 'utf8'))
  return { authorization: `Bearer ${token}` }
}

describe('internal views', () => {
  let network: TestNetwork
  let pdsAgent: AtpAgent
  let seedClient: SeedClient

  let dids: Record<string, DidString>

  beforeAll(async () => {
    await using stack = new AsyncDisposableStack()
    network = stack.use(
      await TestNetwork.create({
        dbPostgresSchema: 'bsky_views_internal',
        bsky: { internalServiceSecrets: { chat: chatSecret } },
      }),
    )
    pdsAgent = network.pds.getAgent()
    seedClient = network.getSeedClient()

    await mixKnownFollowersSeed(seedClient)

    dids = seedClient.dids

    /*
     * Mix of blocks and non, mirroring the known-followers test setup so the
     * social proof results exercise block filtering too.
     */
    await pdsAgent.api.app.bsky.graph.block.create(
      { repo: dids.mix_view },
      { createdAt: new Date().toISOString(), subject: dids.mix_fp_block_res },
      seedClient.getHeaders(dids.mix_view),
    )
    await pdsAgent.api.app.bsky.graph.block.create(
      { repo: dids.mix_sub_1 },
      { createdAt: new Date().toISOString(), subject: dids.mix_sp_block_res },
      seedClient.getHeaders(dids.mix_sub_1),
    )
    const cleanup = stack.move()
    return () => cleanup.disposeAsync()
  })

  beforeEach(async () => network.processAll())

  describe('getProfiles', () => {
    const getProfiles = async (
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

    it('requires internal auth, rejecting standard user auth and the admin password', async () => {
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

    it('returns all profiles, with social proof only for the requested subset', async () => {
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

    it('ignores socialProof dids that are not in dids', async () => {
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

    it('returns no social proof when socialProof is omitted', async () => {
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

    it('returns no viewer state when the token has no sub', async () => {
      const { status, body } = await getProfiles({
        dids: [dids.mix_sub_1],
        socialProof: [dids.mix_sub_1],
      })
      expect(status).toBe(200)
      expect(body.profiles).toHaveLength(1)
      expect(body.profiles[0].viewer).toBeUndefined()
    })

    describe('takedowns', () => {
      // Seed a profile record so we can assert the takedown response carries
      // the full profile (displayName), not just a bare actor stub.
      beforeAll(async () => {
        await seedClient.createProfile(dids.mix_sub_2, 'Taken Down', 'bio')
        await network.processAll()
      })

      afterEach(async () => {
        await network.bsky.ctx.dataplane.untakedownActor({
          did: dids.mix_sub_2,
        })
      })

      it('omits taken-down accounts by default', async () => {
        await network.bsky.ctx.dataplane.takedownActor({ did: dids.mix_sub_2 })
        const { status, body } = await getProfiles(
          { dids: [dids.mix_sub_1, dids.mix_sub_2, dids.mix_sub_3] },
          { viewer: dids.mix_view },
        )
        expect(status).toBe(200)
        expect(body.profiles).toHaveLength(2)
        expect(body.profiles.map((p) => p.did)).not.toContain(dids.mix_sub_2)
      })

      it('includes taken-down accounts when includeTakedowns is set', async () => {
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
    it('returns the requested posts', async () => {
      const post = await seedClient.post(dids.mix_view, 'hello')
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
