import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AppBskyEmbedRecord, type AtpAgent, ids } from '@atproto/api'
import { type SeedClient, TestNetwork } from '@atproto/dev-env'
import { type Users, postgatesSeed } from './seed/postgates.js'

describe('postgates', () => {
  let network: TestNetwork
  let agent: AtpAgent
  let pdsAgent: AtpAgent
  let sc: SeedClient
  let users: Users

  beforeAll(async () => {
    await using stack = new AsyncDisposableStack()
    network = stack.use(
      await TestNetwork.create({
        dbPostgresSchema: 'bsky_tests_postgates',
      }),
    )
    agent = network.bsky.getAgent()
    pdsAgent = network.pds.getAgent()
    sc = network.getSeedClient()

    const result = await postgatesSeed(sc)
    users = result.users
    const cleanup = stack.move()
    return () => cleanup.disposeAsync()
  })

  beforeEach(async () => network.processAll())

  describe(`quotee <-> quoter`, () => {
    it(`quotee detaches own post from quoter`, async () => {
      const quoteePost = await sc.post(users.quotee.did, `post`)
      const quoterPost = await sc.post(
        users.quoter.did,
        `quote post`,
        undefined,
        undefined,
        quoteePost.ref,
      )
      await pdsAgent.api.app.bsky.feed.postgate.create(
        {
          repo: users.quotee.did,
          rkey: quoteePost.ref.uri.rkey,
        },
        {
          post: quoteePost.ref.uriStr,
          createdAt: new Date().toISOString(),
          detachedEmbeddingUris: [quoterPost.ref.uriStr],
        },
        sc.getHeaders(users.quotee.did),
      )
      await network.processAll()

      const root = await agent.api.app.bsky.feed.getPostThread(
        { uri: quoterPost.ref.uriStr },
        {
          headers: await network.serviceHeaders(
            users.viewer.did,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )

      expect(
        // @ts-ignore I know more than you
        AppBskyEmbedRecord.isViewDetached(root.data.thread.post.embed.record),
      ).toBe(true)
    })

    it(`postgate made by bystander has no effect`, async () => {
      const quoteePost = await sc.post(users.quotee.did, `post`)
      const quoterPost = await sc.post(
        users.quoter.did,
        `quote post`,
        undefined,
        undefined,
        quoteePost.ref,
      )
      await pdsAgent.api.app.bsky.feed.postgate.create(
        {
          repo: users.viewer.did,
          rkey: quoteePost.ref.uri.rkey,
        },
        {
          post: quoteePost.ref.uriStr,
          createdAt: new Date().toISOString(),
          detachedEmbeddingUris: [quoterPost.ref.uriStr],
        },
        sc.getHeaders(users.viewer.did),
      )
      await network.processAll()

      const root = await agent.api.app.bsky.feed.getPostThread(
        { uri: quoterPost.ref.uriStr },
        {
          headers: await network.serviceHeaders(
            users.viewer.did,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )

      expect(
        // @ts-ignore I know more than you
        AppBskyEmbedRecord.isViewDetached(root.data.thread.post.embed.record),
      ).toBe(false)
    })
  })

  describe(`embeddingRules`, () => {
    it(`disables quoteposts`, async () => {
      const quoteePost = await sc.post(users.quotee.did, `post`)
      await pdsAgent.api.app.bsky.feed.postgate.create(
        {
          repo: users.quotee.did,
          rkey: quoteePost.ref.uri.rkey,
        },
        {
          post: quoteePost.ref.uriStr,
          createdAt: new Date().toISOString(),
          embeddingRules: [{ $type: 'app.bsky.feed.postgate#disableRule' }],
        },
        sc.getHeaders(users.quotee.did),
      )
      await network.processAll()

      const root = await agent.api.app.bsky.feed.getPostThread(
        { uri: quoteePost.ref.uriStr },
        {
          headers: await network.serviceHeaders(
            users.viewer.did,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )

      expect(
        // @ts-ignore I know more than you
        root.data.thread.post.viewer.embeddingDisabled,
      ).toBe(true)
    })

    it(`quotepost created after quotes disabled hides embed`, async () => {
      const quoteePost = await sc.post(users.quotee.did, `post`)
      await pdsAgent.api.app.bsky.feed.postgate.create(
        {
          repo: users.quotee.did,
          rkey: quoteePost.ref.uri.rkey,
        },
        {
          post: quoteePost.ref.uriStr,
          createdAt: new Date().toISOString(),
          embeddingRules: [{ $type: 'app.bsky.feed.postgate#disableRule' }],
        },
        sc.getHeaders(users.quotee.did),
      )
      await network.processAll()

      const quoterPost = await sc.post(
        users.quoter.did,
        `quote post`,
        undefined,
        undefined,
        quoteePost.ref,
      )
      await network.processAll()

      const root = await agent.api.app.bsky.feed.getPostThread(
        { uri: quoterPost.ref.uriStr },
        {
          headers: await network.serviceHeaders(
            users.viewer.did,
            ids.AppBskyFeedGetPostThread,
          ),
        },
      )

      expect(
        // @ts-ignore I know more than you
        AppBskyEmbedRecord.isViewDetached(root.data.thread.post.embed.record),
      ).toBe(true)
    })
  })
})
