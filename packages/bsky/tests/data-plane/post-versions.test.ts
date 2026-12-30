import * as ui8 from 'uint8arrays'
import { describe, expect, vi } from 'vitest'
import {
  AppBskyFeedGetPostVersions,
  type AppBskyFeedPost,
  ids,
} from '@atproto/api'
import { TID, cidForCbor } from '@atproto/common'
import { usersSeed } from '@atproto/dev-env'
import type { Cid } from '@atproto/lex'
import { lexParse } from '@atproto/lex-json'
import { WriteOpAction } from '@atproto/repo'
import { AtUri, type DidString, toDatetimeString } from '@atproto/syntax'
import type { IndexingService } from '../../src/data-plane/server/indexing/index.js'
import { app, com } from '../../src/lexicons/index.js'
import {
  GetPostVersionsResponse,
  PostInteractionCounts,
  PostVersion,
} from '../../src/proto/bsky_pb.js'
import { networkTestWithSeed } from '../_fixtures.js'

// The tests index records themselves, with the firehose subscription stopped.
const it = networkTestWithSeed(async (sc) => {
  await usersSeed(sc)
  await sc.network.processAll()
  await sc.network.bsky.sub.stop()
})

describe('post version data plane', () => {
  it('stores only an accepted edit and clears history on delete and recreate', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const indexedAt = new Date('2026-01-01T00:00:00.000Z')
    const uri = AtUri.make(
      sc.dids.alice,
      app.bsky.feed.post.$type,
      TID.nextStr(),
    )
    const original = versionedPost('original', indexedAt.toISOString(), [
      'original-label',
    ])
    const originalCid = await cidForCbor(original)
    await network.bsky.sub.indexingSvc.indexRecord(
      uri,
      originalCid,
      original,
      WriteOpAction.Create,
      indexedAt.toISOString(),
    )
    const quoteUri = AtUri.make(
      sc.dids.bob,
      app.bsky.feed.post.$type,
      TID.nextStr(),
    )
    const quoteRecord: AppBskyFeedPost.Record = {
      ...post('quote', indexedAt.toISOString()),
      embed: app.bsky.embed.record.main.$build({
        record: com.atproto.repo.strongRef.main.$build({
          uri: uri.toString(),
          cid: originalCid.toString(),
        }),
      }),
    }
    await network.bsky.sub.indexingSvc.indexRecord(
      quoteUri,
      await cidForCbor(quoteRecord),
      quoteRecord,
      WriteOpAction.Create,
      indexedAt.toISOString(),
    )

    const invalid = { ...original, createdAt: new Date(0).toISOString() }
    await expect(
      network.bsky.sub.indexingSvc.indexRecord(
        uri,
        await cidForCbor(invalid),
        invalid,
        WriteOpAction.Update,
        new Date(indexedAt.getTime() + 500).toISOString(),
      ),
    ).rejects.toMatchObject({ name: 'InvalidPostEditError' })

    const editedAt = new Date(indexedAt.getTime() + 1000)
    const edited = versionedPost('edited', indexedAt.toISOString(), [
      'original-label',
      'edited-label',
    ])
    const editedCid = await cidForCbor(edited)
    await network.bsky.sub.indexingSvc.indexRecord(
      uri,
      editedCid,
      edited,
      WriteOpAction.Update,
      editedAt.toISOString(),
    )

    const withoutCounts = await network.bsky.ctx.dataplane.getPostVersions({
      uri: uri.toString(),
    })
    const records = withoutCounts.versions.map((version) => version.record)
    expect(records.map((record) => record?.cid)).toEqual([
      editedCid.toString(),
      originalCid.toString(),
    ])
    expect(
      records.map(
        (record) =>
          (
            lexParse(
              ui8.toString(record?.record ?? new Uint8Array(), 'utf8'),
            ) as {
              text: string
            }
          ).text,
      ),
    ).toEqual(['edited', 'original'])
    expect(records[0]?.indexedAt?.toDate()).toEqual(indexedAt)
    expect(records[1]?.indexedAt?.toDate()).toEqual(indexedAt)
    expect(records[0]?.editedAt?.toDate()).toEqual(editedAt)
    expect(records[1]?.editedAt).toBeUndefined()
    expect(
      withoutCounts.versions.map((version) => version.interactionCounts),
    ).toEqual([undefined, undefined])

    const withCounts = await network.bsky.ctx.dataplane.getPostVersions({
      uri: uri.toString(),
      includeInteractionCounts: true,
    })
    expect(
      withCounts.versions.map(({ record, version, interactionCounts }) => ({
        cid: record?.cid,
        version,
        quotes: interactionCounts?.quotes,
      })),
    ).toEqual([
      { cid: editedCid.toString(), version: 1, quotes: 0 },
      { cid: originalCid.toString(), version: 0, quotes: 1 },
    ])

    const response = await agent.app.bsky.feed.getPostVersions(
      { uri: uri.toString() },
      {
        headers: await network.serviceHeaders(
          sc.dids.alice,
          ids.AppBskyFeedGetPostVersions,
        ),
      },
    )
    expect(response.data.uri).toBe(uri.toString())
    expect(
      response.data.versions.map((version) => ({
        cid: version.cid,
        text: (version.record as AppBskyFeedPost.Record).text,
        indexedAt: version.indexedAt,
        editedAt: version.editedAt,
        quoteCount: version.quoteCount,
      })),
    ).toEqual([
      {
        cid: editedCid.toString(),
        text: 'edited',
        indexedAt: indexedAt.toISOString(),
        editedAt: editedAt.toISOString(),
        quoteCount: 0,
      },
      {
        cid: originalCid.toString(),
        text: 'original',
        indexedAt: indexedAt.toISOString(),
        editedAt: undefined,
        quoteCount: 1,
      },
    ])
    for (const version of response.data.versions) {
      expect(version).toMatchObject({
        embed: { external: { title: 'versioned post' } },
      })
    }
    expect(response.data.versions[0].labels?.map((label) => label.val)).toEqual(
      ['original-label', 'edited-label'],
    )
    expect(response.data.versions[1].labels?.map((label) => label.val)).toEqual(
      ['original-label'],
    )
    for (const version of response.data.versions) {
      expect(version).not.toHaveProperty('viewCount')
      expect(version.viewer).toBeDefined()
      expect(version.viewer).not.toHaveProperty('like')
      expect(version.viewer).not.toHaveProperty('repost')
      expect(version.viewer).not.toHaveProperty('bookmarked')
    }

    const current = await agent.app.bsky.feed.getPostThread({
      uri: uri.toString(),
    })
    expect(current.data.thread).toMatchObject({
      post: {
        cid: editedCid.toString(),
        editedAt: editedAt.toISOString(),
        quoteCount: 1,
      },
    })
    const quote = await agent.app.bsky.feed.getPostThread({
      uri: quoteUri.toString(),
    })
    expect(quote.data.thread).toMatchObject({
      post: {
        embed: {
          record: { editedAt: editedAt.toISOString() },
        },
      },
    })

    const secondEdit = { ...edited, text: 'second edit' }
    await expect(
      network.bsky.sub.indexingSvc.indexRecord(
        uri,
        await cidForCbor(secondEdit),
        secondEdit,
        WriteOpAction.Update,
        new Date(indexedAt.getTime() + 2000).toISOString(),
      ),
    ).rejects.toMatchObject({ name: 'PostEditLimitError' })

    await network.bsky.sub.indexingSvc.deleteRecord(uri)
    expect(
      await network.bsky.ctx.dataplane.getPostVersions({ uri: uri.toString() }),
    ).toEqual({ versions: [] })
    await expect(
      agent.app.bsky.feed.getPostVersions({ uri: uri.toString() }),
    ).rejects.toBeInstanceOf(AppBskyFeedGetPostVersions.NotFoundError)

    const recreated = post('recreated', indexedAt.toISOString())
    const recreatedCid = await cidForCbor(recreated)
    await network.bsky.sub.indexingSvc.indexRecord(
      uri,
      recreatedCid,
      recreated,
      WriteOpAction.Create,
      new Date(indexedAt.getTime() + 3000).toISOString(),
    )
    const recreatedHistory = await network.bsky.ctx.dataplane.getPostVersions({
      uri: uri.toString(),
    })
    expect(
      recreatedHistory.versions.map((version) => version.record?.cid),
    ).toEqual([recreatedCid.toString()])
    expect(recreatedHistory.versions[0].record?.editedAt).toBeUndefined()
    const recreatedResponse = await agent.app.bsky.feed.getPostVersions({
      uri: uri.toString(),
    })
    expect(recreatedResponse.data.versions).toHaveLength(1)
    expect(recreatedResponse.data.versions[0].cid).toBe(recreatedCid.toString())
    expect(recreatedResponse.data.versions[0]).not.toHaveProperty('editedAt')
  })

  it('uses version-aligned counts from one data-plane call', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const indexedAt = new Date('2026-01-01T00:10:00.000Z')
    const uri = AtUri.make(
      sc.dids.alice,
      app.bsky.feed.post.$type,
      TID.nextStr(),
    )
    const original = post('original', indexedAt.toISOString())
    const originalCid = await cidForCbor(original)
    await network.bsky.sub.indexingSvc.indexRecord(
      uri,
      originalCid,
      original,
      WriteOpAction.Create,
      indexedAt.toISOString(),
    )
    const edited = { ...original, text: 'edited' }
    const editedCid = await cidForCbor(edited)
    await network.bsky.sub.indexingSvc.indexRecord(
      uri,
      editedCid,
      edited,
      WriteOpAction.Update,
      new Date(indexedAt.getTime() + 1000).toISOString(),
    )

    const actual = await network.bsky.ctx.dataplane.getPostVersions({
      uri: uri.toString(),
      includeInteractionCounts: true,
    })
    expect(actual.versions).toHaveLength(2)
    const [current, originalVersion] = actual.versions
    using versionCall = vi
      .spyOn(network.bsky.ctx.dataplane, 'getPostVersions')
      .mockResolvedValue(
        new GetPostVersionsResponse({
          versions: [
            new PostVersion({
              record: current.record,
              version: current.version,
              interactionCounts: new PostInteractionCounts({ likes: 11 }),
            }),
            new PostVersion({
              record: originalVersion.record,
              version: originalVersion.version,
              interactionCounts: new PostInteractionCounts({ likes: 22 }),
            }),
          ],
        }),
      )

    const response = await agent.app.bsky.feed.getPostVersions({
      uri: uri.toString(),
    })
    expect(versionCall).toHaveBeenCalledOnce()
    expect(versionCall).toHaveBeenCalledWith({
      uri: uri.toString(),
      includeInteractionCounts: true,
    })
    expect(
      response.data.versions.map(({ cid, likeCount }) => ({ cid, likeCount })),
    ).toEqual([
      { cid: editedCid.toString(), likeCount: 11 },
      { cid: originalCid.toString(), likeCount: 22 },
    ])
  })

  it('rejects a version response with missing interaction counts', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const indexedAt = new Date('2026-01-01T00:20:00.000Z')
    const uri = AtUri.make(
      sc.dids.alice,
      app.bsky.feed.post.$type,
      TID.nextStr(),
    )
    const original = post('original', indexedAt.toISOString())
    const originalCid = await cidForCbor(original)
    await network.bsky.sub.indexingSvc.indexRecord(
      uri,
      originalCid,
      original,
      WriteOpAction.Create,
      indexedAt.toISOString(),
    )

    const actual = await network.bsky.ctx.dataplane.getPostVersions({
      uri: uri.toString(),
      includeInteractionCounts: true,
    })
    expect(actual.versions).toHaveLength(1)
    using versionCall = vi
      .spyOn(network.bsky.ctx.dataplane, 'getPostVersions')
      .mockResolvedValue(
        new GetPostVersionsResponse({
          versions: [
            new PostVersion({
              record: actual.versions[0].record,
              version: actual.versions[0].version,
            }),
          ],
        }),
      )

    await expect(
      agent.app.bsky.feed.getPostVersions({ uri: uri.toString() }),
    ).rejects.toMatchObject({ status: 500 })
    expect(versionCall).toHaveBeenCalledOnce()
  })

  it('uses canonical rule metadata when presenting every version', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const indexedAt = new Date('2026-01-01T01:00:00.000Z')
    const rootUri = AtUri.make(
      sc.dids.alice,
      app.bsky.feed.post.$type,
      TID.nextStr(),
    )
    const root = post('root', indexedAt.toISOString())
    const rootCid = await cidForCbor(root)
    await network.bsky.sub.indexingSvc.indexRecord(
      rootUri,
      rootCid,
      root,
      WriteOpAction.Create,
      indexedAt.toISOString(),
    )

    const gateUri = AtUri.make(
      sc.dids.alice,
      app.bsky.feed.threadgate.$type,
      rootUri.rkey,
    )
    const gate = app.bsky.feed.threadgate.main.$build({
      post: rootUri.toString(),
      createdAt: toDatetimeString(indexedAt),
      allow: [],
    })
    await network.bsky.sub.indexingSvc.indexRecord(
      gateUri,
      await cidForCbor(gate),
      gate,
      WriteOpAction.Create,
      indexedAt.toISOString(),
    )

    const replyUri = AtUri.make(
      sc.dids.bob,
      app.bsky.feed.post.$type,
      TID.nextStr(),
    )
    const reply = {
      ...post('original reply', indexedAt.toISOString()),
      reply: {
        root: com.atproto.repo.strongRef.main.$build({
          uri: rootUri.toString(),
          cid: rootCid.toString(),
        }),
        parent: com.atproto.repo.strongRef.main.$build({
          uri: rootUri.toString(),
          cid: rootCid.toString(),
        }),
      },
    }
    await network.bsky.sub.indexingSvc.indexRecord(
      replyUri,
      await cidForCbor(reply),
      reply,
      WriteOpAction.Create,
      indexedAt.toISOString(),
    )
    const editedReply = { ...reply, text: 'edited reply' }
    await network.bsky.sub.indexingSvc.indexRecord(
      replyUri,
      await cidForCbor(editedReply),
      editedReply,
      WriteOpAction.Update,
      new Date(indexedAt.getTime() + 1000).toISOString(),
    )
    await network.bsky.sub.indexingSvc.deleteRecord(gateUri)

    const response = await agent.app.bsky.feed.getPostVersions(
      { uri: replyUri.toString() },
      {
        headers: await network.serviceHeaders(
          sc.dids.bob,
          ids.AppBskyFeedGetPostVersions,
        ),
      },
    )
    expect(response.data.versions).toHaveLength(2)
    for (const version of response.data.versions) {
      expect(version.viewer?.replyDisabled).toBe(true)
    }
  })

  it('maps unavailable posts to NotFound and lets the moderation service inspect takedowns', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const indexedAt = new Date('2026-01-02T00:00:00.000Z')
    const [uri, cid, record, action, seenAt] = await preparePost(
      sc.dids.alice,
      'taken down',
      indexedAt,
    )
    await network.bsky.sub.indexingSvc.indexRecord(
      uri,
      cid,
      record,
      action,
      seenAt,
    )

    const missingUri = AtUri.make(
      sc.dids.alice,
      app.bsky.feed.post.$type,
      TID.nextStr(),
    )
    const wrongCollection = AtUri.make(
      sc.dids.alice,
      app.bsky.feed.like.$type,
      TID.nextStr(),
    )
    for (const unavailable of [missingUri, wrongCollection]) {
      await expect(
        agent.app.bsky.feed.getPostVersions({ uri: unavailable.toString() }),
      ).rejects.toBeInstanceOf(AppBskyFeedGetPostVersions.NotFoundError)
    }

    await network.bsky.ctx.dataplane.takedownRecord({
      recordUri: uri.toString(),
      ref: 'post-versions-test',
    })
    try {
      await expect(
        agent.app.bsky.feed.getPostVersions(
          { uri: uri.toString() },
          {
            headers: await network.serviceHeaders(
              sc.dids.bob,
              ids.AppBskyFeedGetPostVersions,
            ),
          },
        ),
      ).rejects.toBeInstanceOf(AppBskyFeedGetPostVersions.NotFoundError)

      const privileged = await agent.app.bsky.feed.getPostVersions(
        { uri: uri.toString() },
        {
          headers: await network.modServiceHeaders(
            ids.AppBskyFeedGetPostVersions,
          ),
        },
      )
      expect(privileged.data.versions).toHaveLength(1)
      expect(privileged.data.versions[0]).toMatchObject({
        uri: uri.toString(),
        cid: cid.toString(),
        record: { text: 'taken down' },
      })
    } finally {
      await network.bsky.ctx.dataplane.untakedownRecord({
        recordUri: uri.toString(),
      })
    }
  })

  it('hides versions across viewer blocks and lets the moderation service inspect them', async ({
    network,
    sc,
  }) => {
    const agent = network.bsky.getAgent()
    const indexedAt = new Date('2026-01-03T00:00:00.000Z')
    const [uri, cid, record, action, seenAt] = await preparePost(
      sc.dids.alice,
      'blocked post',
      indexedAt,
    )
    await network.bsky.sub.indexingSvc.indexRecord(
      uri,
      cid,
      record,
      action,
      seenAt,
    )

    const createBlock = async (blocker: DidString, subject: DidString) => {
      const blockUri = AtUri.make(
        blocker,
        app.bsky.graph.block.$type,
        TID.nextStr(),
      )
      const block = app.bsky.graph.block.main.$build({
        subject,
        createdAt: toDatetimeString(indexedAt),
      })
      await network.bsky.sub.indexingSvc.indexRecord(
        blockUri,
        await cidForCbor(block),
        block,
        WriteOpAction.Create,
        indexedAt.toISOString(),
      )
      return blockUri
    }
    const getPostVersionsAs = async (viewer: DidString) =>
      agent.app.bsky.feed.getPostVersions(
        { uri: uri.toString() },
        {
          headers: await network.serviceHeaders(
            viewer,
            ids.AppBskyFeedGetPostVersions,
          ),
        },
      )

    for (const [blocker, subject] of [
      [sc.dids.alice, sc.dids.bob],
      [sc.dids.bob, sc.dids.alice],
    ] as const) {
      const blockUri = await createBlock(blocker, subject)
      try {
        await expect(getPostVersionsAs(sc.dids.bob)).rejects.toBeInstanceOf(
          AppBskyFeedGetPostVersions.NotFoundError,
        )
      } finally {
        await network.bsky.sub.indexingSvc.deleteRecord(blockUri)
      }
    }

    const blockUri = await createBlock(
      sc.dids.alice,
      network.bsky.ctx.cfg.modServiceDid,
    )
    try {
      const response = await agent.app.bsky.feed.getPostVersions(
        { uri: uri.toString() },
        {
          headers: await network.modServiceHeaders(
            ids.AppBskyFeedGetPostVersions,
          ),
        },
      )
      expect(response.data.versions).toHaveLength(1)
      expect(response.data.versions[0]).toMatchObject({
        uri: uri.toString(),
        cid: cid.toString(),
        record: { text: 'blocked post' },
      })
    } finally {
      await network.bsky.sub.indexingSvc.deleteRecord(blockUri)
    }
  })

  it('measures the edit window from the original indexing time', async ({
    network,
    sc,
  }) => {
    const indexedAt = new Date('2026-01-01T00:00:00.000Z')
    const created = await preparePost(sc.dids.alice, 'original', indexedAt)
    await network.bsky.sub.indexingSvc.indexRecord(...created)

    const [uri] = created
    const outOfOrder = post('stale', indexedAt.toISOString())
    await network.bsky.sub.indexingSvc.indexRecord(
      uri,
      await cidForCbor(outOfOrder),
      outOfOrder,
      WriteOpAction.Update,
      '2026-01-01T00:59:59+01:00',
    )
    expect(
      await network.bsky.ctx.dataplane.getPostVersions({
        uri: uri.toString(),
      }),
    ).toMatchObject({
      versions: [{ record: { cid: created[1].toString() } }],
    })

    const boundary = post('at the boundary', indexedAt.toISOString())
    await network.bsky.sub.indexingSvc.indexRecord(
      uri,
      await cidForCbor(boundary),
      boundary,
      WriteOpAction.Update,
      new Date(indexedAt.getTime() + 5 * 60_000).toISOString(),
    )

    const expired = post('too late', indexedAt.toISOString())
    await expect(
      network.bsky.sub.indexingSvc.indexRecord(
        uri,
        await cidForCbor(expired),
        expired,
        WriteOpAction.Update,
        new Date(indexedAt.getTime() + 5 * 60_000 + 1).toISOString(),
      ),
    ).rejects.toMatchObject({ name: 'PostEditWindowError' })
    const { versions } = await network.bsky.ctx.dataplane.getPostVersions({
      uri: uri.toString(),
    })
    expect(versions).toHaveLength(2)
  })

  it('returns current-first version counts, preserving repeated CIDs', async ({
    network,
    sc,
  }) => {
    const db = network.bsky.db.db
    const subject = `at://${sc.dids.alice}/${app.bsky.feed.post.$type}/${TID.nextStr()}`
    const firstCid = (await cidForCbor({ version: 1 })).toString()
    const secondCid = (await cidForCbor({ version: 2 })).toString()
    const thirdCid = (await cidForCbor({ version: 3 })).toString()
    const now = new Date('2026-01-04T00:00:00.000Z')
    const at = (offset: number) =>
      new Date(now.getTime() + offset).toISOString()

    await db
      .insertInto('record')
      .values({
        uri: subject,
        cid: firstCid,
        did: sc.dids.alice,
        json: JSON.stringify(post('current', at(0))),
        indexedAt: at(0),
        editedAt: at(3),
        takedownRef: null,
        tags: null,
      })
      .execute()
    await db
      .insertInto('post_version')
      .values([
        {
          uri: subject,
          cid: secondCid,
          json: JSON.stringify(post('second', at(0))),
          editedAt: at(2),
        },
        {
          uri: subject,
          cid: firstCid,
          json: JSON.stringify(post('first', at(0))),
          editedAt: at(1),
        },
        {
          uri: subject,
          cid: thirdCid,
          json: JSON.stringify(post('original', at(0))),
          editedAt: null,
        },
      ])
      .execute()

    await Promise.all([
      db
        .insertInto('like')
        .values({
          uri: `at://${sc.dids.bob}/app.bsky.feed.like/${TID.nextStr()}`,
          cid: (await cidForCbor({ kind: 'like' })).toString(),
          creator: sc.dids.bob,
          subject,
          subjectCid: firstCid,
          via: null,
          viaCid: null,
          createdAt: at(0),
          indexedAt: at(0),
        })
        .execute(),
      db
        .insertInto('repost')
        .values({
          uri: `at://${sc.dids.carol}/app.bsky.feed.repost/${TID.nextStr()}`,
          cid: (await cidForCbor({ kind: 'repost' })).toString(),
          creator: sc.dids.carol,
          subject,
          subjectCid: secondCid,
          via: null,
          viaCid: null,
          createdAt: at(0),
          indexedAt: at(0),
        })
        .execute(),
      db
        .insertInto('quote')
        .values({
          uri: `at://${sc.dids.carol}/${app.bsky.feed.post.$type}/${TID.nextStr()}`,
          cid: (await cidForCbor({ kind: 'quote' })).toString(),
          subject,
          subjectCid: firstCid,
          createdAt: at(0),
          indexedAt: at(0),
        })
        .execute(),
      db
        .insertInto('bookmark')
        .values({
          creator: sc.dids.bob,
          key: TID.nextStr(),
          subjectUri: subject,
          subjectCid: secondCid,
          indexedAt: at(0),
        })
        .execute(),
      db
        .insertInto('post')
        .values({
          uri: `at://${sc.dids.bob}/${app.bsky.feed.post.$type}/${TID.nextStr()}`,
          cid: (await cidForCbor({ kind: 'reply' })).toString(),
          creator: sc.dids.bob,
          text: 'reply',
          replyRoot: subject,
          replyRootCid: firstCid,
          replyParent: subject,
          replyParentCid: firstCid,
          langs: null,
          tags: null,
          createdAt: at(0),
          indexedAt: at(0),
        })
        .execute(),
      db
        .insertInto('post')
        .values({
          uri: `at://${sc.dids.carol}/${app.bsky.feed.post.$type}/${TID.nextStr()}`,
          cid: (
            await cidForCbor({ kind: 'threadgate-violating-reply' })
          ).toString(),
          creator: sc.dids.carol,
          text: 'threadgate-violating reply',
          replyRoot: subject,
          replyRootCid: firstCid,
          replyParent: subject,
          replyParentCid: firstCid,
          langs: null,
          tags: null,
          violatesThreadGate: true,
          createdAt: at(0),
          indexedAt: at(0),
        })
        .execute(),
    ])

    const { versions } = await network.bsky.ctx.dataplane.getPostVersions({
      uri: subject,
      includeInteractionCounts: true,
    })
    expect(
      versions.map(({ record, version, interactionCounts }) => ({
        cid: record?.cid,
        version,
        likes: interactionCounts?.likes,
        reposts: interactionCounts?.reposts,
        replies: interactionCounts?.replies,
        quotes: interactionCounts?.quotes,
        bookmarks: interactionCounts?.bookmarks,
      })),
    ).toEqual([
      {
        cid: firstCid,
        version: 3,
        likes: 1,
        reposts: 0,
        replies: 1,
        quotes: 1,
        bookmarks: 0,
      },
      {
        cid: secondCid,
        version: 2,
        likes: 0,
        reposts: 1,
        replies: 0,
        quotes: 0,
        bookmarks: 1,
      },
      {
        cid: firstCid,
        version: 1,
        likes: 1,
        reposts: 0,
        replies: 1,
        quotes: 1,
        bookmarks: 0,
      },
      {
        cid: thirdCid,
        version: 0,
        likes: 0,
        reposts: 0,
        replies: 0,
        quotes: 0,
        bookmarks: 0,
      },
    ])

    expect(
      await network.bsky.ctx.dataplane.getPostVersions({
        uri: `${subject}-missing`,
        includeInteractionCounts: true,
      }),
    ).toEqual({ versions: [] })
  })
})

function versionedPost(
  text: string,
  createdAt: string,
  labels: string[],
): AppBskyFeedPost.Record {
  return {
    $type: app.bsky.feed.post.$type,
    text,
    createdAt,
    embed: {
      $type: app.bsky.embed.external.$type,
      external: {
        uri: 'https://example.com/versioned-post',
        title: 'versioned post',
        description: 'versioned post description',
      },
    },
    labels: com.atproto.label.defs.selfLabels.$build({
      values: labels.map((val) => ({ val })),
    }),
  }
}

function post(text: string, createdAt: string): AppBskyFeedPost.Record {
  return {
    $type: app.bsky.feed.post.$type,
    text,
    createdAt,
  }
}

async function preparePost(
  did: string,
  text: string,
  timestamp: Date,
): Promise<[AtUri, Cid, AppBskyFeedPost.Record, WriteOpAction.Create, string]> {
  const record = post(text, timestamp.toISOString())
  return [
    AtUri.make(did, app.bsky.feed.post.$type, TID.nextStr()),
    await cidForCbor(record),
    record,
    WriteOpAction.Create,
    timestamp.toISOString(),
  ] satisfies Parameters<IndexingService['indexRecord']>
}
