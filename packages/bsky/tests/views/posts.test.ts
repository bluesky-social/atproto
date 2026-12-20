import { describe, expect } from 'vitest'
import {
  AppBskyEmbedGallery,
  type AppBskyEmbedRecord,
  type AppBskyEmbedRecordWithMedia,
  type AppBskyEmbedVideo,
  type AppBskyFeedPost,
  type Un$Typed,
  ids,
} from '@atproto/api'
import { assetPath, basicSeed } from '@atproto/dev-env'
import { networkTestWithSeed } from '../_fixtures.js'
import {
  forSnapshot,
  stripViewerFromPost,
  uriWithHandleAuthority,
} from '../_util.js'

const it = networkTestWithSeed(async (sc) => {
  const { network } = sc
  await basicSeed(sc)

  await sc.createAccount('eve', {
    handle: 'eve.test',
    email: 'eve@eve.com',
    password: 'hunter2',
  })
  await sc.post(sc.dids.eve, 'post will go down')

  await sc.createAccount('frankie', {
    handle: 'frankie.test',
    email: 'frankie@frankie.com',
    password: 'hunter2',
  })
  await sc.post(sc.dids.frankie, 'account will go down')

  await network.processAll()

  await network.bsky.ctx.dataplane.takedownRecord({
    recordUri: sc.posts[sc.dids.eve][0].ref.uriStr,
  })

  await network.bsky.ctx.dataplane.takedownActor({
    did: sc.dids.frankie,
  })
})

describe('pds posts views', () => {
  it.beforeEach(({ network }) => network.processAll())

  it('fetches posts', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const uris = [
      sc.posts[sc.dids.alice][0].ref.uriStr,
      sc.posts[sc.dids.alice][1].ref.uriStr,
      sc.posts[sc.dids.bob][0].ref.uriStr,
      sc.posts[sc.dids.carol][0].ref.uriStr,
      sc.posts[sc.dids.dan][1].ref.uriStr,
      sc.replies[sc.dids.alice][0].ref.uriStr,
    ]
    const posts = await agent.api.app.bsky.feed.getPosts(
      { uris },
      {
        headers: await network.serviceHeaders(
          sc.dids.alice,
          ids.AppBskyFeedGetPosts,
        ),
      },
    )

    expect(posts.data.posts.length).toBe(uris.length)
    expect(forSnapshot(posts.data.posts)).toMatchSnapshot()
  })

  it(`omits not-found posts`, async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    // This is a valid post AT-URI (from a prod post), but it shouldn't exist in the test env.
    const badPostUri =
      'at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.post/3m5yqexldn22q'

    const uris = [
      sc.posts[sc.dids.alice][0].ref.uriStr,
      sc.posts[sc.dids.alice][1].ref.uriStr,
      sc.posts[sc.dids.bob][0].ref.uriStr,
      badPostUri,
    ]
    const posts = await agent.app.bsky.feed.getPosts(
      { uris },
      {
        headers: await network.serviceHeaders(
          sc.dids.alice,
          ids.AppBskyFeedGetPosts,
        ),
      },
    )

    expect(posts.data.posts.length).toBe(uris.length - 1)
    expect(posts.data.posts.map((p) => p.uri).includes(badPostUri)).toBe(false)
  })

  it(`omits taken-down posts`, async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    // Taken-down post.
    const badPostUri = sc.posts[sc.dids.eve][0].ref.uriStr

    const uris = [
      sc.posts[sc.dids.alice][0].ref.uriStr,
      sc.posts[sc.dids.alice][1].ref.uriStr,
      sc.posts[sc.dids.bob][0].ref.uriStr,
      badPostUri,
    ]
    const posts = await agent.app.bsky.feed.getPosts(
      { uris },
      {
        headers: await network.serviceHeaders(
          sc.dids.alice,
          ids.AppBskyFeedGetPosts,
        ),
      },
    )

    expect(posts.data.posts.length).toBe(uris.length - 1)
    expect(posts.data.posts.map((p) => p.uri).includes(badPostUri)).toBe(false)
  })

  it(`omits posts by taken-down accounts`, async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    // Taken-down account.
    const badPostUri = sc.posts[sc.dids.frankie][0].ref.uriStr

    const uris = [
      sc.posts[sc.dids.alice][0].ref.uriStr,
      sc.posts[sc.dids.alice][1].ref.uriStr,
      sc.posts[sc.dids.bob][0].ref.uriStr,
      badPostUri,
    ]
    const posts = await agent.app.bsky.feed.getPosts(
      { uris },
      {
        headers: await network.serviceHeaders(
          sc.dids.alice,
          ids.AppBskyFeedGetPosts,
        ),
      },
    )

    expect(posts.data.posts.length).toBe(uris.length - 1)
    expect(posts.data.posts.map((p) => p.uri).includes(badPostUri)).toBe(false)
  })

  it('fetches posts unauthed', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const uris = [
      sc.posts[sc.dids.alice][0].ref.uriStr,
      sc.posts[sc.dids.alice][1].ref.uriStr,
      sc.posts[sc.dids.bob][0].ref.uriStr,
      sc.posts[sc.dids.carol][0].ref.uriStr,
      sc.posts[sc.dids.dan][1].ref.uriStr,
      sc.replies[sc.dids.alice][0].ref.uriStr,
    ]

    const authed = await agent.api.app.bsky.feed.getPosts(
      { uris },
      {
        headers: await network.serviceHeaders(
          sc.dids.alice,
          ids.AppBskyFeedGetPosts,
        ),
      },
    )
    const unauthed = await agent.api.app.bsky.feed.getPosts({
      uris,
    })
    const stripped = authed.data.posts.map((p) => stripViewerFromPost(p))
    expect(unauthed.data.posts).toEqual(stripped)
  })

  it('handles repeat uris', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const uris = [
      sc.posts[sc.dids.alice][0].ref.uriStr,
      sc.posts[sc.dids.alice][0].ref.uriStr,
      sc.posts[sc.dids.bob][0].ref.uriStr,
      sc.posts[sc.dids.alice][0].ref.uriStr,
      sc.posts[sc.dids.bob][0].ref.uriStr,
    ]

    const posts = await agent.api.app.bsky.feed.getPosts({ uris })

    expect(posts.data.posts.length).toBe(2)
    const receivedUris = posts.data.posts.map((p) => p.uri).sort()
    const expected = [
      sc.posts[sc.dids.alice][0].ref.uriStr,
      sc.posts[sc.dids.bob][0].ref.uriStr,
    ].sort()
    expect(receivedUris).toEqual(expected)
  })

  it('rejects uris with handle authorities', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const post = sc.posts[sc.dids.alice][0]
    const handleUri = uriWithHandleAuthority(
      post.ref.uriStr,
      sc.accounts[sc.dids.alice].handle,
    )

    await expect(
      agent.api.app.bsky.feed.getPosts({ uris: [handleUri] }),
    ).rejects.toMatchObject({ status: 400, error: 'InvalidRequest' })

    // DID authorities are unaffected.
    const posts = await agent.api.app.bsky.feed.getPosts({
      uris: [post.ref.uriStr],
    })
    expect(posts.data.posts.length).toBe(1)
  })

  it('allows for creating posts with tags', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const post: Un$Typed<AppBskyFeedPost.Record> = {
      text: 'hello world',
      tags: ['javascript', 'hehe'],
      createdAt: new Date().toISOString(),
    }

    const { uri } = await pdsAgent.api.app.bsky.feed.post.create(
      { repo: sc.dids.alice },
      post,
      sc.getHeaders(sc.dids.alice),
    )

    await network.processAll()

    const { data } = await agent.api.app.bsky.feed.getPosts({ uris: [uri] })

    expect(data.posts.length).toBe(1)
    // @ts-ignore we know it's a post record
    expect(data.posts[0].record.tags).toEqual(['javascript', 'hehe'])
  })

  it('embeds video.', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const { data: video } = await pdsAgent.api.com.atproto.repo.uploadBlob(
      Buffer.from('notarealvideo'),
      {
        headers: sc.getHeaders(sc.dids.alice),
        encoding: 'video/mp4',
      },
    )
    const { uri } = await pdsAgent.api.app.bsky.feed.post.create(
      { repo: sc.dids.alice },
      {
        text: 'video',
        createdAt: new Date().toISOString(),
        embed: {
          $type: 'app.bsky.embed.video',
          video: video.blob,
          alt: 'alt text',
          aspectRatio: { height: 3, width: 4 },
        } satisfies AppBskyEmbedVideo.Main,
      },
      sc.getHeaders(sc.dids.alice),
    )
    await network.processAll()
    const { data } = await agent.app.bsky.feed.getPosts({ uris: [uri] })
    expect(data.posts.length).toBe(1)
    expect(forSnapshot(data.posts[0])).toMatchSnapshot()
  })

  it('embeds video with record.', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const { data: video } = await pdsAgent.api.com.atproto.repo.uploadBlob(
      Buffer.from('notarealvideo'),
      {
        headers: sc.getHeaders(sc.dids.alice),
        encoding: 'video/mp4',
      },
    )
    const embedRecord = await pdsAgent.api.app.bsky.feed.post.create(
      { repo: sc.dids.alice },
      {
        text: 'embedded',
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(sc.dids.alice),
    )
    const { uri } = await pdsAgent.api.app.bsky.feed.post.create(
      { repo: sc.dids.alice },
      {
        text: 'video',
        createdAt: new Date().toISOString(),
        embed: {
          $type: 'app.bsky.embed.recordWithMedia',
          record: {
            record: {
              uri: embedRecord.uri,
              cid: embedRecord.cid,
            },
          } satisfies AppBskyEmbedRecord.Main,
          media: {
            $type: 'app.bsky.embed.video',
            video: video.blob,
            alt: 'alt text',
            aspectRatio: { height: 3, width: 4 },
          } satisfies AppBskyEmbedVideo.Main,
        } satisfies AppBskyEmbedRecordWithMedia.Main,
      },
      sc.getHeaders(sc.dids.alice),
    )
    await network.processAll()
    const { data } = await agent.app.bsky.feed.getPosts({ uris: [uri] })
    expect(data.posts.length).toBe(1)
    expect(forSnapshot(data.posts[0])).toMatchSnapshot()
  })

  it('embeds gallery.', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const img1 = await sc.uploadFile(
      sc.dids.alice,
      assetPath('key-landscape-small.jpg'),
      'image/jpeg',
    )
    const img2 = await sc.uploadFile(
      sc.dids.alice,
      assetPath('key-portrait-small.jpg'),
      'image/jpeg',
    )
    const { uri } = await pdsAgent.api.app.bsky.feed.post.create(
      { repo: sc.dids.alice },
      {
        text: 'gallery',
        createdAt: new Date().toISOString(),
        embed: {
          $type: 'app.bsky.embed.gallery',
          items: [
            {
              $type: 'app.bsky.embed.gallery#image',
              image: img1.image,
              alt: 'landscape',
              aspectRatio: { width: 4, height: 3 },
            },
            {
              $type: 'app.bsky.embed.gallery#image',
              image: img2.image,
              alt: 'portrait',
              aspectRatio: { width: 3, height: 4 },
            },
          ],
        } satisfies AppBskyEmbedGallery.Main,
      },
      sc.getHeaders(sc.dids.alice),
    )
    await network.processAll()
    const { data } = await agent.app.bsky.feed.getPosts({ uris: [uri] })
    expect(data.posts.length).toBe(1)
    expect(forSnapshot(data.posts[0])).toMatchSnapshot()
  })

  it('embeds gallery with record.', async ({ network, sc }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const img = await sc.uploadFile(
      sc.dids.alice,
      assetPath('key-landscape-small.jpg'),
      'image/jpeg',
    )
    const embedRecord = await pdsAgent.api.app.bsky.feed.post.create(
      { repo: sc.dids.alice },
      {
        text: 'embedded',
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(sc.dids.alice),
    )
    const { uri } = await pdsAgent.api.app.bsky.feed.post.create(
      { repo: sc.dids.alice },
      {
        text: 'gallery + record',
        createdAt: new Date().toISOString(),
        embed: {
          $type: 'app.bsky.embed.recordWithMedia',
          record: {
            record: {
              uri: embedRecord.uri,
              cid: embedRecord.cid,
            },
          } satisfies AppBskyEmbedRecord.Main,
          media: {
            $type: 'app.bsky.embed.gallery',
            items: [
              {
                $type: 'app.bsky.embed.gallery#image',
                image: img.image,
                alt: 'landscape',
                aspectRatio: { width: 4, height: 3 },
              },
            ],
          } satisfies AppBskyEmbedGallery.Main,
        } satisfies AppBskyEmbedRecordWithMedia.Main,
      },
      sc.getHeaders(sc.dids.alice),
    )
    await network.processAll()
    const { data } = await agent.app.bsky.feed.getPosts({ uris: [uri] })
    expect(data.posts.length).toBe(1)
    expect(forSnapshot(data.posts[0])).toMatchSnapshot()
  })

  it('truncates gallery view to soft limit of 10 items.', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const pdsAgent = network.pds.getAgent()
    const img = await sc.uploadFile(
      sc.dids.alice,
      assetPath('key-landscape-small.jpg'),
      'image/jpeg',
    )
    const items: AppBskyEmbedGallery.Main['items'] = Array.from(
      { length: 11 },
      (_, i) => ({
        $type: 'app.bsky.embed.gallery#image',
        image: img.image,
        alt: `item ${i}`,
        aspectRatio: { width: 4, height: 3 },
      }),
    )
    const { uri } = await pdsAgent.api.app.bsky.feed.post.create(
      { repo: sc.dids.alice },
      {
        text: 'oversize gallery',
        createdAt: new Date().toISOString(),
        embed: {
          $type: 'app.bsky.embed.gallery',
          items,
        } satisfies AppBskyEmbedGallery.Main,
      },
      sc.getHeaders(sc.dids.alice),
    )
    await network.processAll()
    const { data } = await agent.app.bsky.feed.getPosts({ uris: [uri] })
    expect(data.posts.length).toBe(1)
    const embed = data.posts[0].embed
    if (!embed || !AppBskyEmbedGallery.isView(embed)) {
      throw new Error('expected gallery view')
    }
    expect(embed.items).toHaveLength(10)
    // Verify the AppView keeps the head of the items list (not the tail).
    embed.items.forEach((item, i) => {
      if (AppBskyEmbedGallery.isViewImage(item)) {
        expect(item.alt).toBe(`item ${i}`)
      }
    })
  })
})
