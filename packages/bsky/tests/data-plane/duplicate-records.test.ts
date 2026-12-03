import { describe, expect } from 'vitest'
import { ids } from '@atproto/api'
import { TID, cidForCbor } from '@atproto/common'
import type { TestNetwork } from '@atproto/dev-env'
import { networkTest } from '@atproto/dev-infra/fixtures'
import { WriteOpAction } from '@atproto/repo'
import { AtUri } from '@atproto/syntax'

type Database = TestNetwork['bsky']['db']

const it = networkTest

const did = 'did:example:alice'

const countRecords = async (db: Database, table: string) => {
  const got = await db.db
    .selectFrom(table as any)
    .selectAll()
    .where('creator', '=', did)
    .execute()
  return got.length
}

describe('duplicate record', () => {
  it('dedupes reposts', async ({ network }) => {
    const db = network.bsky.db
    const subject = AtUri.make(did, ids.AppBskyFeedPost, TID.nextStr())
    const subjectCid = await cidForCbor({ test: 'blah' })
    const coll = ids.AppBskyFeedRepost
    const uris: AtUri[] = []
    for (let i = 0; i < 5; i++) {
      const repost = {
        $type: coll,
        subject: {
          uri: subject.toString(),
          cid: subjectCid.toString(),
        },
        createdAt: new Date().toISOString(),
      }
      const uri = AtUri.make(did, coll, TID.nextStr())
      const cid = await cidForCbor(repost)
      await network.bsky.sub.indexingSvc.indexRecord(
        uri,
        cid,
        repost,
        WriteOpAction.Create,
        repost.createdAt,
      )
      uris.push(uri)
    }

    let count = await countRecords(db, 'repost')
    expect(count).toBe(1)

    await network.bsky.sub.indexingSvc.deleteRecord(uris[0], false)

    count = await countRecords(db, 'repost')
    expect(count).toBe(1)

    await network.bsky.sub.indexingSvc.deleteRecord(uris[1], true)

    count = await countRecords(db, 'repost')
    expect(count).toBe(0)
  })

  it('dedupes like', async ({ network }) => {
    const db = network.bsky.db
    const subject = AtUri.make(did, ids.AppBskyFeedPost, TID.nextStr())
    const subjectCid = await cidForCbor({ test: 'blah' })
    const coll = ids.AppBskyFeedLike
    const uris: AtUri[] = []
    for (let i = 0; i < 5; i++) {
      const like = {
        $type: coll,
        subject: {
          uri: subject.toString(),
          cid: subjectCid.toString(),
        },
        createdAt: new Date().toISOString(),
      }
      const uri = AtUri.make(did, coll, TID.nextStr())
      const cid = await cidForCbor(like)
      await network.bsky.sub.indexingSvc.indexRecord(
        uri,
        cid,
        like,
        WriteOpAction.Create,
        like.createdAt,
      )
      uris.push(uri)
    }

    let count = await countRecords(db, 'like')
    expect(count).toBe(1)

    await network.bsky.sub.indexingSvc.deleteRecord(uris[0], false)

    count = await countRecords(db, 'like')
    expect(count).toBe(1)
    const got = await db.db
      .selectFrom('like')
      .where('creator', '=', did)
      .selectAll()
      .executeTakeFirst()
    expect(got?.uri).toEqual(uris[1].toString())

    await network.bsky.sub.indexingSvc.deleteRecord(uris[1], true)

    count = await countRecords(db, 'like')
    expect(count).toBe(0)
  })

  it('dedupes follows', async ({ network }) => {
    const db = network.bsky.db
    const coll = ids.AppBskyGraphFollow
    const uris: AtUri[] = []
    for (let i = 0; i < 5; i++) {
      const follow = {
        $type: coll,
        subject: 'did:example:bob',
        createdAt: new Date().toISOString(),
      }
      const uri = AtUri.make(did, coll, TID.nextStr())
      const cid = await cidForCbor(follow)
      await network.bsky.sub.indexingSvc.indexRecord(
        uri,
        cid,
        follow,
        WriteOpAction.Create,
        follow.createdAt,
      )
      uris.push(uri)
    }

    let count = await countRecords(db, 'follow')
    expect(count).toBe(1)

    await network.bsky.sub.indexingSvc.deleteRecord(uris[0], false)

    count = await countRecords(db, 'follow')
    expect(count).toBe(1)

    await network.bsky.sub.indexingSvc.deleteRecord(uris[1], true)

    count = await countRecords(db, 'follow')
    expect(count).toBe(0)
  })

  it('does not promote duplicate reference-list opt-outs', async ({
    network,
  }) => {
    const db = network.bsky.db
    const subject = AtUri.make(
      'did:example:bob',
      ids.AppBskyGraphList,
      TID.nextStr(),
    )
    const coll = ids.AppBskyGraphReferencelistoptout
    const uris: AtUri[] = []
    for (let i = 0; i < 2; i++) {
      const optOut = {
        $type: coll,
        subject: subject.toString(),
        createdAt: new Date().toISOString(),
      }
      const uri = AtUri.make(did, coll, TID.nextStr())
      const cid = await cidForCbor(optOut)
      await network.bsky.sub.indexingSvc.indexRecord(
        uri,
        cid,
        optOut,
        WriteOpAction.Create,
        optOut.createdAt,
      )
      uris.push(uri)
    }

    expect(await countRecords(db, 'reference_list_opt_out')).toBe(1)
    await network.bsky.sub.indexingSvc.deleteRecord(uris[0], false)
    expect(await countRecords(db, 'reference_list_opt_out')).toBe(0)
  })

  it('does not index invalid reference-list opt-out subjects', async ({
    network,
  }) => {
    const db = network.bsky.db
    const coll = ids.AppBskyGraphReferencelistoptout
    const subjects = [
      AtUri.make('alice.test', ids.AppBskyGraphList, TID.nextStr()),
      AtUri.make('did:example:bob', ids.AppBskyFeedPost, TID.nextStr()),
    ]
    for (const subject of subjects) {
      const optOut = {
        $type: coll,
        subject: subject.toString(),
        createdAt: new Date().toISOString(),
      }
      await network.bsky.sub.indexingSvc.indexRecord(
        AtUri.make(did, coll, TID.nextStr()),
        await cidForCbor(optOut),
        optOut,
        WriteOpAction.Create,
        optOut.createdAt,
      )
    }

    expect(await countRecords(db, 'reference_list_opt_out')).toBe(0)
  })
})
