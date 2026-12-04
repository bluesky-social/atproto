import util from 'node:util'
import { request } from 'undici'
import { assert, describe, expect } from 'vitest'
import {
  AppBskyEmbedExternal,
  AppBskyEmbedImages,
  AppBskyEmbedRecord,
  AppBskyFeedDefs,
  ids,
} from '@atproto/api'
import { type RecordRef, assetPath } from '@atproto/dev-env'
import type { app } from '../../src/lexicons/index.js'
import { networkTestWithSeed } from '../_fixtures.js'
import basicSeed from '../seeds/basic.js'

const it = networkTestWithSeed(async (sc) => {
  const { network } = sc
  await basicSeed(sc, { addModLabels: network.bsky })
  await network.processAll()
  await network.bsky.sub.stop()
})
  // The replies that a test creates, for the test after it.
  .extend(
    'refs',
    { scope: 'file' },
    () => ({}) as { replyRef1: RecordRef; replyRef2: RecordRef },
  )

describe('proxy read after write', () => {
  it.beforeEach(async ({ network }) => network.processAll())

  it('handles read after write on profiles', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    await sc.updateProfile(alice, { displayName: 'blah' })
    const res = await agent.api.app.bsky.actor.getProfile(
      { actor: alice },
      { headers: { ...sc.getHeaders(alice) } },
    )
    expect(res.data.displayName).toEqual('blah')
    expect(res.data.description).toBeUndefined()
  })

  it('handles image formatting', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    assert(network.pds.ctx.cfg.bskyAppView)
    const blob = await sc.uploadFile(
      alice,
      assetPath('key-landscape-small.jpg'),
      'image/jpeg',
    )
    await sc.updateProfile(alice, { displayName: 'blah', avatar: blob.image })

    const res = await agent.api.app.bsky.actor.getProfile(
      { actor: alice },
      { headers: { ...sc.getHeaders(alice) } },
    )
    expect(res.data.avatar).toEqual(
      util.format(
        network.pds.ctx.cfg.bskyAppView.cdnUrlPattern,
        'avatar',
        alice,
        blob.image.ref.toString(),
      ),
    )
  })

  it('handles read after write on getAuthorFeed', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const res = await agent.api.app.bsky.feed.getAuthorFeed(
      { actor: alice },
      { headers: { ...sc.getHeaders(alice) } },
    )
    for (const item of res.data.feed) {
      if (item.post.author.did === alice) {
        expect(item.post.author.displayName).toEqual('blah')
      }
    }
  })

  it('handles read after write on threads', async ({ network, sc, refs }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const reply1 = await sc.reply(
      alice,
      sc.posts[alice][0].ref,
      sc.posts[alice][0].ref,
      'another reply',
    )
    const reply2 = await sc.reply(
      alice,
      sc.posts[alice][0].ref,
      reply1.ref,
      'another another reply',
    )
    refs.replyRef1 = reply1.ref
    refs.replyRef2 = reply2.ref
    const res = await agent.api.app.bsky.feed.getPostThread(
      { uri: sc.posts[alice][0].ref.uriStr },
      { headers: { ...sc.getHeaders(alice) } },
    )
    const thread = res.data.thread as app.bsky.feed.defs.ThreadViewPost
    const layerOne = thread.replies as app.bsky.feed.defs.ThreadViewPost[]
    expect(layerOne.length).toBe(1)
    expect(layerOne[0].post.uri).toEqual(reply1.ref.uriStr)
    const layerTwo = layerOne[0].replies as app.bsky.feed.defs.ThreadViewPost[]
    expect(layerTwo.length).toBe(1)
    expect(layerTwo[0].post.uri).toEqual(reply2.ref.uriStr)

    const aliceHandle = sc.accounts[alice].handle
    const handleUriStr = thread.post.uri.replace(alice, aliceHandle)
    expect(handleUriStr).not.toEqual(thread.post.uri)
    const handleRes = await agent.api.app.bsky.feed.getPostThread(
      { uri: handleUriStr },
      { headers: { ...sc.getHeaders(alice) } },
    )
    expect(handleRes.data.thread).toEqual(res.data.thread)
  })

  it('handles read after write on a thread that is not found on appview', async ({
    network,
    sc,
    refs: { replyRef1, replyRef2 },
  }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const res = await agent.api.app.bsky.feed.getPostThread(
      { uri: replyRef1.uriStr },
      { headers: { ...sc.getHeaders(alice) } },
    )
    const thread = res.data.thread as app.bsky.feed.defs.ThreadViewPost
    expect(thread.post.uri).toEqual(replyRef1.uriStr)
    expect(
      (thread.parent as app.bsky.feed.defs.ThreadViewPost).post.uri,
    ).toEqual(sc.posts[alice][0].ref.uriStr)
    expect(thread.replies?.length).toEqual(1)
    expect(
      (thread.replies?.at(0) as app.bsky.feed.defs.ThreadViewPost).post.uri,
    ).toEqual(replyRef2.uriStr)

    const aliceHandle = sc.accounts[alice].handle
    const handleUriStr = thread.post.uri.replace(alice, aliceHandle)
    expect(handleUriStr).not.toEqual(thread.post.uri)
    const handleRes = await agent.api.app.bsky.feed.getPostThread(
      { uri: handleUriStr },
      { headers: { ...sc.getHeaders(alice) } },
    )
    expect(handleRes.data.thread).toEqual(res.data.thread)
  })

  it('handles read after write on threads with record embeds', async ({
    network,
    sc,
  }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    assert(network.pds.ctx.cfg.bskyAppView)
    const img = await sc.uploadFile(
      alice,
      assetPath('key-landscape-small.jpg'),
      'image/jpeg',
    )
    const replyRes1 = await agent.api.app.bsky.feed.post.create(
      { repo: alice },
      {
        text: 'images test',
        reply: {
          root: sc.posts[alice][2].ref.raw,
          parent: sc.posts[alice][2].ref.raw,
        },
        embed: {
          $type: 'app.bsky.embed.images',
          images: [
            {
              image: img.image,
              aspectRatio: { height: 2, width: 1 },
              alt: 'alt text',
            },
          ],
        },
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(alice),
    )
    const replyRes2 = await agent.api.app.bsky.feed.post.create(
      { repo: alice },
      {
        text: 'external test',
        reply: {
          root: sc.posts[alice][2].ref.raw,
          parent: {
            uri: replyRes1.uri,
            cid: replyRes1.cid,
          },
        },
        embed: {
          $type: 'app.bsky.embed.external',
          external: {
            uri: 'https://example.com',
            title: 'TestImage',
            description: 'testLink',
            thumb: img.image,
          },
        },
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(alice),
    )

    const res = await agent.api.app.bsky.feed.getPostThread(
      { uri: sc.posts[alice][2].ref.uriStr },
      { headers: { ...sc.getHeaders(alice) } },
    )
    assert(AppBskyFeedDefs.isThreadViewPost(res.data.thread))
    assert(res.data.thread.replies, 'replies is undefined')
    const { replies } = res.data.thread
    expect(replies.length).toBe(1)
    assert(AppBskyFeedDefs.isThreadViewPost(replies[0]))
    expect(replies[0].post.uri).toEqual(replyRes1.uri)
    const { embed } = replies[0].post
    assert(AppBskyEmbedImages.isView(embed))
    expect(embed.images[0].fullsize).toEqual(
      util.format(
        network.pds.ctx.cfg.bskyAppView.cdnUrlPattern,
        'feed_fullsize',
        alice,
        img.image.ref.toString(),
      ),
    )
    expect(embed.images[0].aspectRatio).toEqual({ height: 2, width: 1 })
    expect(embed.images[0].alt).toBe('alt text')
    assert(replies[0].replies, 'replies[0].replies is undefined')
    expect(replies[0].replies.length).toBe(1)
    assert(AppBskyFeedDefs.isThreadViewPost(replies[0].replies[0]))
    expect(replies[0].replies[0].post.uri).toEqual(replyRes2.uri)
    const external = replies[0].replies[0].post.embed
    assert(external)
    assert(AppBskyEmbedExternal.isView(external))
    expect(external.external.title).toEqual('TestImage')
    expect(external.external.thumb).toEqual(
      util.format(
        network.pds.ctx.cfg.bskyAppView.cdnUrlPattern,
        'feed_thumbnail',
        alice,
        img.image.ref.toString(),
      ),
    )
  })

  it('handles read after write on threads with record embeds', async ({
    network,
    sc,
  }) => {
    const agent = network.pds.getAgent()
    const { alice, carol } = sc.dids
    const replyRes = await agent.api.app.bsky.feed.post.create(
      { repo: alice },
      {
        text: 'blah',
        reply: {
          root: sc.posts[carol][0].ref.raw,
          parent: sc.posts[carol][0].ref.raw,
        },
        embed: {
          $type: 'app.bsky.embed.record',
          record: sc.posts[alice][0].ref.raw,
        },
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(alice),
    )
    const res = await agent.api.app.bsky.feed.getPostThread(
      { uri: sc.posts[carol][0].ref.uriStr },
      { headers: { ...sc.getHeaders(alice) } },
    )
    assert(AppBskyFeedDefs.isThreadViewPost(res.data.thread))
    assert(res.data.thread.replies, 'replies is undefined')
    const { replies } = res.data.thread
    expect(replies.length).toBe(1)
    assert(AppBskyFeedDefs.isThreadViewPost(replies[0]))
    expect(replies[0].post.uri).toEqual(replyRes.uri)
    const embed = replies[0].post.embed
    assert(AppBskyEmbedRecord.isView(embed))
    const { record } = embed
    assert('uri' in record) // @TODO: assert based in "$type"
    expect(record.uri).toEqual(sc.posts[alice][0].ref.uriStr)
  })

  it('handles read after write on getTimeline', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const postRes = await agent.api.app.bsky.feed.post.create(
      { repo: alice },
      {
        text: 'poast',
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(alice),
    )
    const res = await agent.api.app.bsky.feed.getTimeline(
      {},
      { headers: { ...sc.getHeaders(alice) } },
    )
    expect(res.data.feed[0].post.uri).toEqual(postRes.uri)
  })

  it('passes the appview cursors through the timeline munge', async ({
    network,
    sc,
  }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const postRes = await agent.api.app.bsky.feed.post.create(
      { repo: alice },
      {
        text: 'cursor passthrough poast',
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(alice),
    )
    const res = await agent.api.app.bsky.feed.getTimeline(
      { limit: 2 },
      { headers: { ...sc.getHeaders(alice) } },
    )
    expect(res.data.feed[0].post.uri).toEqual(postRes.uri)

    // The local post is spliced into the feed, but the cursors describe the
    // appview's page and pass through untouched.
    const direct = await network.bsky.getAgent().app.bsky.feed.getTimeline(
      { limit: 2 },
      {
        headers: await network.serviceHeaders(
          alice,
          ids.AppBskyFeedGetTimeline,
        ),
      },
    )
    expect(direct.data.startCursor).toBeDefined()
    expect(res.data.startCursor).toEqual(direct.data.startCursor)
    expect(res.data.cursor).toEqual(direct.data.cursor)
  })

  it('forwards since to the appview through the timeline munge', async ({
    network,
    sc,
  }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const postRes = await agent.api.app.bsky.feed.post.create(
      { repo: alice },
      {
        text: 'bounded poast',
        createdAt: new Date().toISOString(),
      },
      sc.getHeaders(alice),
    )
    const bskyAgent = network.bsky.getAgent()
    const headers = await network.serviceHeaders(
      alice,
      ids.AppBskyFeedGetTimeline,
    )

    // A position part-way down the appview's feed, so that a read bounded by
    // it has something to return without being the whole feed.
    const firstPage = await bskyAgent.app.bsky.feed.getTimeline(
      { limit: 2 },
      { headers },
    )
    assert(firstPage.data.cursor, 'expected a cursor')
    const secondPage = await bskyAgent.app.bsky.feed.getTimeline(
      { limit: 2, cursor: firstPage.data.cursor },
      { headers },
    )
    assert(secondPage.data.startCursor, 'expected a start cursor')
    const since = secondPage.data.startCursor

    const direct = await bskyAgent.app.bsky.feed.getTimeline(
      { since },
      { headers },
    )
    expect(direct.data.feed.map((item) => item.post.uri)).toEqual(
      firstPage.data.feed.map((item) => item.post.uri),
    )
    expect(direct.data.cursor).toEqual(since)

    const proxied = await agent.api.app.bsky.feed.getTimeline(
      { since },
      { headers: { ...sc.getHeaders(alice) } },
    )
    // The local post is spliced on top of the appview's bounded page; the page
    // itself, and both cursors, are what the appview returned.
    const directUris = direct.data.feed.map((item) => item.post.uri)
    const proxiedUris = proxied.data.feed.map((item) => item.post.uri)
    expect(proxiedUris).toContain(postRes.uri)
    expect(proxiedUris.filter((uri) => directUris.includes(uri))).toEqual(
      directUris,
    )
    expect(proxied.data.cursor).toEqual(since)
    expect(proxied.data.startCursor).toEqual(direct.data.startCursor)
  })

  it('returns lag headers', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const res = await agent.api.app.bsky.feed.getTimeline(
      {},
      { headers: { ...sc.getHeaders(alice) } },
    )
    const lag = res.headers['atproto-upstream-lag']
    assert(lag !== undefined)
    const parsed = parseInt(lag)
    expect(parsed > 0).toBe(true)
  })

  it('negotiates encoding', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const identity = await agent.api.app.bsky.feed.getTimeline(
      {},
      { headers: { ...sc.getHeaders(alice), 'accept-encoding': 'identity' } },
    )
    expect(identity.headers['content-encoding']).toBeUndefined()

    const gzip = await agent.api.app.bsky.feed.getTimeline(
      {},
      {
        headers: { ...sc.getHeaders(alice), 'accept-encoding': 'gzip, *;q=0' },
      },
    )
    expect(gzip.headers['content-encoding']).toBe('gzip')
  })

  it('defaults to identity encoding', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    // Not using the "agent" because "fetch()" will add "accept-encoding: gzip,
    // deflate" if not "accept-encoding" header is provided
    const res = await request(
      new URL(`/xrpc/app.bsky.feed.getTimeline`, agent.dispatchUrl),
      {
        headers: { ...sc.getHeaders(alice) },
      },
    )
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-encoding']).toBeUndefined()
  })

  it('falls back to identity encoding', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    const invalid = await agent.api.app.bsky.feed.getTimeline(
      {},
      { headers: { ...sc.getHeaders(alice), 'accept-encoding': 'invalid' } },
    )

    expect(invalid.headers['content-encoding']).toBeUndefined()
  })

  it('errors when failing to negotiate encoding', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    await expect(
      agent.api.app.bsky.feed.getTimeline(
        {},
        {
          headers: {
            ...sc.getHeaders(alice),
            'accept-encoding': 'invalid, *;q=0',
          },
        },
      ),
    ).rejects.toThrow(
      expect.objectContaining({
        status: 406,
        message: 'this service does not support any of the requested encodings',
      }),
    )
  })

  it('errors on invalid content-encoding format', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { alice } = sc.dids
    await expect(
      agent.api.app.bsky.feed.getTimeline(
        {},
        {
          headers: {
            ...sc.getHeaders(alice),
            'accept-encoding': ';q=1',
          },
        },
      ),
    ).rejects.toThrow(
      expect.objectContaining({
        status: 400,
        message: 'Invalid accept-encoding: ";q=1"',
      }),
    )
  })
})
