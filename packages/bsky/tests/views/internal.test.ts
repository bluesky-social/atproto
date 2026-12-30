import { SignJWT } from 'jose'
import { assert, describe, expect, vi } from 'vitest'
import type { AppBskyActorDefs } from '@atproto/api'
import { Client } from '@atproto/lex-client'
import { currentDatetimeString } from '@atproto/syntax'
import { app, internal } from '../../src/lexicons/index.js'
import { networkTestWithSeed } from '../_fixtures.js'
import { mixKnownFollowersSeed } from '../seed/known-followers.js'

const chatSecret = 'chat-secret-for-internal-views-tests'

const internalHeaders = async (lxm: string, sub?: string) => {
  const token = await new SignJWT({ iss: 'chat', aud: 'bsky', lxm, sub })
    .setProtectedHeader({ alg: 'HS256', typ: 'internal+jwt' })
    .setExpirationTime('1m')
    .sign(Buffer.from(chatSecret, 'utf8'))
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
      body: internal.bsky.actor.getProfiles.$InputBody,
      opts: { viewer?: string; headers?: Record<string, string> } = {},
    ) => {
      const method = internal.bsky.actor.getProfiles
      const headers =
        opts.headers ?? (await internalHeaders(method.$lxm, opts.viewer))
      const res = await fetch(`${network.bsky.url}/xrpc/${method.$lxm}`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      return {
        status: res.status,
        body: (await res.json()) as {
          profiles: AppBskyActorDefs.ProfileViewDetailed[]
        },
      }
    }
  })
  .extend('internalClient', { scope: 'file' }, ({ network }) => {
    return new Client(network.bsky.url)
  })

describe('internal views', () => {
  it.beforeEach(({ network }) => network.processAll())

  describe('getProfiles', () => {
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
            moderationOptions: { includeTakedowns: true },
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

  describe('authentication', () => {
    it.for([
      { method: internal.bsky.actor.getProfiles, body: { dids: [] } },
      { method: internal.bsky.feed.getPosts, body: { uris: [] } },
      {
        method: internal.bsky.graph.getRelationships,
        body: { actor: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa' },
      },
      {
        method: internal.bsky.feed.getPostThread,
        body: {
          uri: 'at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/app.bsky.feed.post/1',
        },
      },
      {
        method: internal.bsky.feed.getQuotes,
        body: {
          uri: 'at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/app.bsky.feed.post/1',
        },
      },
      {
        method: internal.bsky.feed.getAuthorFeed,
        body: { actor: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa' },
      },
      {
        method: internal.bsky.identity.resolveHandle,
        body: { handle: 'alice.test' },
      },
      { method: internal.bsky.unspecced.getTrends, body: {} },
    ])(
      'requires internal auth for $method.$lxm',
      async ({ method, body }, { network }) => {
        const res = await fetch(`${network.bsky.url}/xrpc/${method.$lxm}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
        await res.arrayBuffer()
        expect(res.status).toBe(401)
      },
    )
  })

  describe('getPosts', () => {
    it('returns the requested posts', async ({
      network,
      sc,
      internalClient,
    }) => {
      const post = await sc.post(sc.dids.mix_view, 'hello')
      await network.processAll()
      const method = internal.bsky.feed.getPosts
      const body = await internalClient.call(
        method,
        { uris: [post.ref.uriStr] },
        { headers: await internalHeaders(method.$lxm) },
      )
      expect(body.posts.map((post) => post.uri)).toEqual([post.ref.uriStr])
    })

    it('includes taken-down posts only when requested in moderationOptions', async ({
      network,
      sc,
      internalClient,
      onTestFinished,
    }) => {
      const method = internal.bsky.feed.getPosts
      const post = await sc.post(sc.dids.mix_sub_1, 'taken-down POST view')
      await network.processAll()
      const recordUri = post.ref.uriStr
      await network.bsky.ctx.dataplane.takedownRecord({ recordUri })
      onTestFinished(async () => {
        await network.bsky.ctx.dataplane.untakedownRecord({ recordUri })
      })
      const headers = await internalHeaders(method.$lxm)
      const excluded = await internalClient.call(
        method,
        { uris: [recordUri] },
        { headers },
      )
      expect(excluded.posts).toEqual([])

      const included = await internalClient.call(
        method,
        { uris: [recordUri], moderationOptions: { includeTakedowns: true } },
        { headers },
      )
      expect(included.posts.map((post) => post.uri)).toEqual([recordUri])
    })

    it('includes third-party blocked quotes only when requested in moderationOptions', async ({
      network,
      sc,
      internalClient,
    }) => {
      const method = internal.bsky.feed.getPosts
      const { dids } = sc
      const quoted = await sc.post(dids.mix_sub_3, 'quoted POST view')
      const quote = await sc.post(
        dids.mix_sub_1,
        'quoting POST view',
        undefined,
        undefined,
        quoted.ref,
      )
      await network.pds
        .getAgent()
        .api.app.bsky.graph.block.create(
          { repo: dids.mix_sub_1 },
          { subject: dids.mix_sub_3, createdAt: currentDatetimeString() },
          sc.getHeaders(dids.mix_sub_1),
        )
      await network.processAll()
      const headers = await internalHeaders(method.$lxm, dids.mix_view)
      const excluded = await internalClient.call(
        method,
        { uris: [quote.ref.uriStr] },
        { headers },
      )
      const blockedEmbed = excluded.posts[0].embed
      assert(app.bsky.embed.record.view.$matches(blockedEmbed))
      assert(app.bsky.embed.record.viewBlocked.$matches(blockedEmbed.record))

      const included = await internalClient.call(
        method,
        {
          uris: [quote.ref.uriStr],
          moderationOptions: { include3pBlocks: true },
        },
        { headers },
      )
      const embed = included.posts[0].embed
      assert(app.bsky.embed.record.view.$matches(embed))
      assert(app.bsky.embed.record.viewRecord.$matches(embed.record))
      expect(embed.record.uri).toBe(quoted.ref.uriStr)
    })
  })

  describe('getRelationships', () => {
    it('resolves the actor handle and returns relationships in both directions', async ({
      sc,
      internalClient,
    }) => {
      const method = internal.bsky.graph.getRelationships
      const body = await internalClient.call(
        method,
        {
          actor: sc.accounts[sc.dids.mix_res].handle,
          others: [sc.dids.mix_sub_1, sc.dids.mix_view],
        },
        { headers: await internalHeaders(method.$lxm) },
      )
      expect(body.actor).toBe(sc.dids.mix_res)
      expect(body.relationships).toHaveLength(2)
      const [relationship, follower] = body.relationships
      assert(app.bsky.graph.defs.relationship.$matches(relationship))
      expect(relationship.did).toBe(sc.dids.mix_sub_1)
      expect(relationship.following).toBeDefined()
      assert(app.bsky.graph.defs.relationship.$matches(follower))
      expect(follower.did).toBe(sc.dids.mix_view)
      expect(follower.following).toBeUndefined()
      expect(follower.followedBy).toBeDefined()
    })
  })

  describe('getPostThread', () => {
    it('includes a taken-down thread only when requested', async ({
      network,
      sc,
      internalClient,
      onTestFinished,
    }) => {
      const post = await sc.post(sc.dids.mix_sub_2, 'taken-down thread')
      await network.processAll()
      const recordUri = post.ref.uriStr
      await network.bsky.ctx.dataplane.takedownRecord({ recordUri })
      onTestFinished(async () => {
        await network.bsky.ctx.dataplane.untakedownRecord({ recordUri })
      })
      const method = internal.bsky.feed.getPostThread
      const headers = await internalHeaders(method.$lxm, sc.dids.mix_view)
      const excluded = await internalClient.xrpcSafe(method, {
        body: { uri: recordUri },
        headers,
      })
      assert(!excluded.success)
      expect(excluded.error).toBe('NotFound')

      const included = await internalClient.call(
        method,
        { uri: recordUri, moderationOptions: { includeTakedowns: true } },
        { headers },
      )
      assert(app.bsky.feed.defs.threadViewPost.$matches(included.thread))
      expect(included.thread.post.uri).toBe(recordUri)
    })

    it('returns the requested thread', async ({
      network,
      sc,
      internalClient,
    }) => {
      const root = await sc.post(sc.dids.mix_sub_2, 'thread root')
      await network.processAll()
      const method = internal.bsky.feed.getPostThread
      const headers = await internalHeaders(method.$lxm)
      const body = await internalClient.call(
        method,
        { uri: root.ref.uriStr },
        { headers },
      )
      assert(app.bsky.feed.defs.threadViewPost.$matches(body.thread))
      expect(body.thread.post.uri).toBe(root.ref.uriStr)
    })
  })

  describe('getQuotes', () => {
    it('includes third-party blocked quotes only when requested', async ({
      network,
      sc,
      internalClient,
      onTestFinished,
    }) => {
      const author = sc.dids.mix_sub_2
      const quotedAuthor = sc.dids.mix_res
      const quoted = await sc.post(quotedAuthor, 'third-party block target')
      const quote = await sc.post(
        author,
        'third-party blocked quote',
        undefined,
        undefined,
        quoted.ref,
      )
      await sc.block(author, quotedAuthor)
      onTestFinished(async () => {
        await sc.unblock(author, quotedAuthor)
        await network.processAll()
      })
      await network.processAll()
      const method = internal.bsky.feed.getQuotes
      const headers = await internalHeaders(method.$lxm, sc.dids.mix_view)
      const excluded = await internalClient.call(
        method,
        { uri: quoted.ref.uriStr },
        { headers },
      )
      expect(excluded.posts).toEqual([])

      const included = await internalClient.call(
        method,
        {
          uri: quoted.ref.uriStr,
          moderationOptions: { include3pBlocks: true },
        },
        { headers },
      )
      expect(included.posts.map((post) => post.uri)).toEqual([quote.ref.uriStr])
    })

    it('includes taken-down quotes only when requested', async ({
      network,
      sc,
      internalClient,
      onTestFinished,
    }) => {
      const quoted = await sc.post(sc.dids.mix_res, 'takedown quote target')
      const quote = await sc.post(
        sc.dids.mix_sub_2,
        'taken-down quote',
        undefined,
        undefined,
        quoted.ref,
      )
      await network.processAll()
      const recordUri = quote.ref.uriStr
      await network.bsky.ctx.dataplane.takedownRecord({ recordUri })
      onTestFinished(async () => {
        await network.bsky.ctx.dataplane.untakedownRecord({ recordUri })
      })
      const method = internal.bsky.feed.getQuotes
      const headers = await internalHeaders(method.$lxm)
      const excluded = await internalClient.call(
        method,
        { uri: quoted.ref.uriStr },
        { headers },
      )
      expect(excluded.posts).toEqual([])

      const included = await internalClient.call(
        method,
        {
          uri: quoted.ref.uriStr,
          moderationOptions: { includeTakedowns: true },
        },
        { headers },
      )
      expect(included.posts.map((post) => post.uri)).toEqual([recordUri])
    })

    it('returns the quotes of a post', async ({
      network,
      sc,
      internalClient,
    }) => {
      const quoted = await sc.post(sc.dids.mix_sub_2, 'internal quote target')
      const quote = await sc.post(
        sc.dids.mix_sub_1,
        'internal quote',
        undefined,
        undefined,
        quoted.ref,
      )
      await network.processAll()
      const method = internal.bsky.feed.getQuotes
      const body = await internalClient.call(
        method,
        { uri: quoted.ref.uriStr },
        { headers: await internalHeaders(method.$lxm) },
      )
      expect(body.uri).toBe(quoted.ref.uriStr)
      expect(body.posts.map((post) => post.uri)).toEqual([quote.ref.uriStr])
    })
  })

  describe('getAuthorFeed', () => {
    it('includes taken-down posts only when requested', async ({
      network,
      sc,
      internalClient,
      onTestFinished,
    }) => {
      const actor = sc.dids.mix_sub_2
      const post = await sc.post(actor, 'taken-down author feed post')
      await network.processAll()
      const recordUri = post.ref.uriStr
      await network.bsky.ctx.dataplane.takedownRecord({ recordUri })
      onTestFinished(async () => {
        await network.bsky.ctx.dataplane.untakedownRecord({ recordUri })
      })
      const method = internal.bsky.feed.getAuthorFeed
      const headers = await internalHeaders(method.$lxm)
      const excluded = await internalClient.call(method, { actor }, { headers })
      expect(excluded.feed.map((item) => item.post.uri)).not.toContain(
        recordUri,
      )

      const included = await internalClient.call(
        method,
        { actor, moderationOptions: { includeTakedowns: true } },
        { headers },
      )
      expect(included.feed.map((item) => item.post.uri)).toContain(recordUri)
    })

    it('returns an author feed', async ({ network, sc, internalClient }) => {
      const post = await sc.post(sc.dids.mix_view, 'internal author feed')
      await network.processAll()
      const method = internal.bsky.feed.getAuthorFeed
      const actor = sc.accounts[sc.dids.mix_view].handle
      const headers = await internalHeaders(method.$lxm)
      const body = await internalClient.call(method, { actor }, { headers })
      expect(body.feed.map((item) => item.post.uri)).toContain(post.ref.uriStr)
    })
  })

  describe('resolveHandle', () => {
    it('resolves a handle through internal auth', async ({
      sc,
      internalClient,
    }) => {
      const method = internal.bsky.identity.resolveHandle
      const body = await internalClient.call(
        method,
        { handle: sc.accounts[sc.dids.mix_sub_1].handle },
        { headers: await internalHeaders(method.$lxm) },
      )
      expect(body.did).toBe(sc.dids.mix_sub_1)
    })
  })

  describe('getTrends', () => {
    it('hydrates trend actors and filters blocks using the token subject', async ({
      network,
      sc,
      internalClient,
    }) => {
      const iris = new Client({
        fetchHandler: async () => {
          return Response.json({
            recIdStr: 'internal-trends',
            trends: [
              {
                topic: 'internal',
                displayName: 'Internal',
                link: '/search?q=internal',
                startedAt: currentDatetimeString(),
                postCount: 2,
                dids: [sc.dids.mix_sub_1, sc.dids.mix_fp_block_res],
              },
            ],
          })
        },
      })
      using irisOverride = vi
        .spyOn(network.bsky.ctx, 'irisClient', 'get')
        .mockReturnValue(iris)
      const method = internal.bsky.unspecced.getTrends
      const body = await internalClient.call(
        method,
        {},
        {
          headers: await internalHeaders(method.$lxm, sc.dids.mix_view),
        },
      )
      expect(body.recIdStr).toBe('internal-trends')
      expect(irisOverride).toHaveBeenCalled()
      expect(body.trends).toHaveLength(1)
      expect(body.trends[0].actors.map((actor) => actor.did)).toEqual([
        sc.dids.mix_sub_1,
      ])
    })
  })
})
