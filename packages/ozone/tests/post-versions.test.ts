import { describe, expect } from 'vitest'
import { ComAtprotoModerationDefs, ids } from '@atproto/api'
import type { TestNetwork } from '@atproto/dev-env'
import { AtUri } from '@atproto/syntax'
import { basicTest } from './_fixtures.js'

// A post of alice's, reported in its first version, then edited.
const it = basicTest.extend(
  'versions',
  { scope: 'file' },
  async ({ network, sc }) => {
    const createdAt = new Date().toISOString()
    // Same createdAt for both versions: edits may not change it.
    const post = await sc.post(
      sc.dids.alice,
      'version one',
      undefined,
      undefined,
      undefined,
      { createdAt },
    )
    const uri = post.ref.uriStr
    const v1Cid = post.ref.cidStr
    await network.processAll()

    await sc.createReport({
      reportedBy: sc.dids.bob,
      reasonType: ComAtprotoModerationDefs.REASONRUDE,
      subject: { $type: 'com.atproto.repo.strongRef', uri, cid: v1Cid },
    })

    const { data } = await sc.agent.com.atproto.repo.putRecord(
      {
        repo: sc.dids.alice,
        collection: ids.AppBskyFeedPost,
        rkey: new AtUri(uri).rkey,
        swapRecord: v1Cid,
        record: {
          $type: ids.AppBskyFeedPost,
          text: 'version two',
          createdAt,
        },
      },
      { headers: sc.getHeaders(sc.dids.alice), encoding: 'application/json' },
    )
    const v2Cid = data.cid
    await network.processAll()

    const { ozone } = network
    const agent = ozone.getAgent()
    const getRecord = async (cid?: string) => {
      const { data } = await agent.tools.ozone.moderation.getRecord(
        { uri, cid },
        { headers: await ozone.modHeaders(ids.ToolsOzoneModerationGetRecord) },
      )
      return data
    }

    return { uri, v1Cid, v2Cid, getRecord }
  },
)

describe('post versions', () => {
  it('gets the reported version of an edited post by its cid', async ({
    versions: { v1Cid, getRecord },
  }) => {
    const record = await getRecord(v1Cid)
    expect(record.cid).toBe(v1Cid)
    expect(record.value.text).toBe('version one')
  })

  it('gets the current version without a cid', async ({
    versions: { v2Cid, getRecord },
  }) => {
    const record = await getRecord()
    expect(record.cid).toBe(v2Cid)
    expect(record.value.text).toBe('version two')
  })

  it('fails for a cid that is not a version of the post', async ({
    sc,
    versions: { getRecord },
  }) => {
    const other = sc.posts[sc.dids.bob][0].ref.cidStr
    await expect(getRecord(other)).rejects.toMatchObject({
      error: 'RecordNotFound',
    })
  })

  it('proxies post versions to the appview', async ({
    network,
    versions: { uri, v1Cid, v2Cid },
  }) => {
    const { ozone } = network
    const agent = ozone.getAgent()
    const { data } = await agent.app.bsky.feed.getPostVersions(
      { uri },
      { headers: await ozone.modHeaders(ids.AppBskyFeedGetPostVersions) },
    )
    expect(data.versions.map((v) => [v.cid, v.record.text])).toEqual([
      [v2Cid, 'version two'],
      [v1Cid, 'version one'],
    ])
  })

  it('negates a label applied to an earlier version', async ({
    network,
    versions: { uri, v1Cid, v2Cid },
  }) => {
    const modClient = network.ozone.getModClient()
    const label = async (
      cid: string,
      vals: { create?: string[]; negate?: string[] },
    ) =>
      modClient.emitEvent({
        event: {
          $type: 'tools.ozone.moderation.defs#modEventLabel',
          createLabelVals: vals.create ?? [],
          negateLabelVals: vals.negate ?? [],
        },
        subject: { $type: 'com.atproto.repo.strongRef', uri, cid },
      })
    await label(v1Cid, { create: ['versioned'] })
    await label(v2Cid, { negate: ['versioned'] })

    expect(await queryLabels(network, uri, 'versioned')).toEqual([
      { cid: v1Cid, neg: true },
    ])
  })

  it('reverses a takedown of an earlier version', async ({
    network,
    versions: { uri, v1Cid, v2Cid },
  }) => {
    const modClient = network.ozone.getModClient()
    await modClient.emitEvent({
      event: { $type: 'tools.ozone.moderation.defs#modEventTakedown' },
      subject: { $type: 'com.atproto.repo.strongRef', uri, cid: v1Cid },
    })
    await modClient.emitEvent({
      event: { $type: 'tools.ozone.moderation.defs#modEventReverseTakedown' },
      subject: { $type: 'com.atproto.repo.strongRef', uri, cid: v2Cid },
    })

    expect(await queryLabels(network, uri, '!takedown')).toEqual([
      { cid: v1Cid, neg: true },
    ])
  })

  // Mutates the post, so it runs last.
  it('serves versions of a taken-down post', async ({
    network,
    sc,
    versions: { uri, v1Cid, v2Cid, getRecord },
  }) => {
    const { ozone } = network
    const agent = ozone.getAgent()
    const modClient = ozone.getModClient()
    await modClient.emitEvent({
      event: { $type: 'tools.ozone.moderation.defs#modEventTakedown' },
      subject: { $type: 'com.atproto.repo.strongRef', uri, cid: v2Cid },
    })
    await network.bsky.ctx.dataplane.takedownRecord({ recordUri: uri })
    await network.processAll()

    // The post is hidden from regular viewers...
    const bskyAgent = network.bsky.getAgent()
    const { data: posts } = await bskyAgent.app.bsky.feed.getPosts(
      { uris: [uri] },
      {
        headers: await network.serviceHeaders(
          sc.dids.bob,
          ids.AppBskyFeedGetPosts,
        ),
      },
    )
    expect(posts.posts).toEqual([])

    // ...but moderators still see the reported version.
    const record = await getRecord(v1Cid)
    expect(record.cid).toBe(v1Cid)
    expect(record.value.text).toBe('version one')

    const { data } = await agent.app.bsky.feed.getPostVersions(
      { uri },
      { headers: await ozone.modHeaders(ids.AppBskyFeedGetPostVersions) },
    )
    expect(data.versions.map((v) => v.cid)).toEqual([v2Cid, v1Cid])
  })
})

async function queryLabels(network: TestNetwork, uri: string, val: string) {
  const { data } = await network.ozone
    .getAgent()
    .com.atproto.label.queryLabels({ uriPatterns: [uri] })
  return data.labels
    .filter((label) => label.val === val)
    .map((label) => ({ cid: label.cid, neg: !!label.neg }))
}
