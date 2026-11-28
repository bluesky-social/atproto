import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { encode } from '@atproto/lex-cbor'
import { cidForCbor } from '@atproto/lex-data'
import { WriteOpAction } from '@atproto/repo'
import type { DidString, NsidString } from '@atproto/syntax'
import { AtUri, SpaceRef } from '@atproto/syntax'
import {
  SPACE_DID,
  type SpaceTestDb,
  countOf,
  createSpaceTestDb,
  expectIndexed,
  lastQueryOn,
  putRecords,
} from './_test-db.test.js'

// Each space query must read only the rows it returns, through an index, and
// never sort a whole space. These run the actor store's real queries against an
// in-memory database and check their plans with EXPLAIN QUERY PLAN.

const TYPE = 'com.example.group' as NsidString
const FOO = 'com.example.foo' as NsidString

describe('space record paging', () => {
  let h: SpaceTestDb
  const ref = new SpaceRef(SPACE_DID, TYPE, 'abc')
  const other = new SpaceRef(SPACE_DID, TYPE, 'xyz')
  const space = ref.toString()
  const uriOf = (collection: string, rkey: string) =>
    ref.recordUri(h.space.did, collection as NsidString, rkey).toString()

  const PK_RANGE = /sqlite_autoindex_space_record_1 \(uri>\? AND uri<\?\)/

  beforeAll(async () => {
    await using stack = new AsyncDisposableStack()
    h = stack.use(await createSpaceTestDb())
    await putRecords(h, ref, [
      [FOO, 'a'],
      [FOO, 'b'],
      [FOO, 'c'],
      ['com.example.foo.bar', 'a'],
      ['com.example.foo2', 'a'],
    ])
    await putRecords(h, other, [[FOO, 'a']])
    const cleanup = stack.move()
    return () => cleanup.disposeAsync()
  })

  const streamPaths = async () => {
    const paths: string[] = []
    for await (const row of h.space.streamRecords(space)) {
      paths.push(`${row.collection}/${row.rkey}`)
    }
    return paths
  }

  it('streamRecords pages without sorting', async () => {
    await streamPaths()
    expectIndexed(h.plan(lastQueryOn(h.queries, 'space_record')), PK_RANGE)
  })

  // EXPLAIN QUERY PLAN prints (uri>? AND uri<?) whichever bound the seek
  // starts from. With two bounds on one side, SQLite seeks on one and checks
  // the other row by row, so a cursor must replace the range's bound.
  it('seeks to the cursor rather than filtering by it', async () => {
    await h.space.listRecords(space, {
      limit: 2,
      excludeValues: true,
      cursor: uriOf(FOO, 'b'),
    })
    expect(countOf(lastQueryOn(h.queries, 'space_record'), '"uri" < ?')).toBe(1)

    await h.space.listRecords(space, {
      limit: 2,
      excludeValues: true,
      collection: FOO,
      cursor: uriOf(FOO, 'b'),
    })
    expect(countOf(lastQueryOn(h.queries, 'space_record'), '"uri" < ?')).toBe(1)

    // The last page streamRecords reads starts from a cursor.
    await streamPaths()
    expect(countOf(lastQueryOn(h.queries, 'space_record'), '"uri" > ?')).toBe(1)
  })

  it('listRecords pages without sorting', async () => {
    await h.space.listRecords(space, { limit: 2, excludeValues: true })
    expectIndexed(h.plan(lastQueryOn(h.queries, 'space_record')), PK_RANGE)

    await h.space.listRecords(space, {
      limit: 2,
      excludeValues: true,
      cursor: uriOf(FOO, 'b'),
    })
    expectIndexed(h.plan(lastQueryOn(h.queries, 'space_record')), PK_RANGE)

    await h.space.listRecords(space, {
      limit: 2,
      excludeValues: true,
      collection: FOO,
    })
    expectIndexed(h.plan(lastQueryOn(h.queries, 'space_record')), PK_RANGE)
  })

  // Record-path order, as a serialized repo requires. That differs from
  // (collection, rkey) order when one NSID is a prefix of another.
  it('streamRecords returns record-path order', async () => {
    const paths = await streamPaths()
    expect(paths).toEqual([...paths].sort((a, b) => (a < b ? -1 : 1)))
    expect(paths).toEqual([
      'com.example.foo.bar/a',
      'com.example.foo/a',
      'com.example.foo/b',
      'com.example.foo/c',
      'com.example.foo2/a',
    ])
  })

  it('listRecords filters by collection exactly', async () => {
    const list = (cursor?: string, limit = 10) =>
      h.space.listRecords(space, {
        limit,
        cursor,
        collection: FOO,
        excludeValues: true,
      })
    const rkeys = async (cursor?: string) =>
      (await list(cursor)).map((row) => row.rkey)

    expect(await rkeys()).toEqual(['c', 'b', 'a'])

    const paged: string[] = []
    let cursor: string | undefined
    for (;;) {
      const page = await list(cursor, 1)
      if (page.length === 0) break
      paged.push(page[0].rkey)
      cursor = page[0].uri
    }
    expect(paged).toEqual(['c', 'b', 'a'])

    // A cursor from another collection bounds the listing as it would anywhere.
    expect(await rkeys(uriOf('com.example.foo2', 'a'))).toEqual(['c', 'b', 'a'])
    expect(await rkeys(uriOf('com.example.foo.bar', 'a'))).toEqual([])
  })

  it('space_record carries only the path index beside its primary key', () => {
    const names = h.sqlite
      .prepare(
        `select name from sqlite_master where type = 'index' and tbl_name = 'space_record' order by name`,
      )
      .all()
      .map((row) => (row as { name: string }).name)
    expect(names).toEqual([
      'space_record_path_idx',
      'sqlite_autoindex_space_record_1',
    ])
  })
})

describe('listSpaces', () => {
  let h: SpaceTestDb
  const ALICE = 'did:example:alice' as DidString
  const A = 'com.example.a' as NsidString
  const B = 'com.example.b' as NsidString
  const refs = {
    1: new SpaceRef(ALICE, A, '1'),
    2: new SpaceRef(ALICE, A, '2'),
    3: new SpaceRef(ALICE, B, '3'),
    4: new SpaceRef(ALICE, A, '4'), // tombstoned
    5: new SpaceRef('did:example:alicea' as DidString, A, '5'),
    6: new SpaceRef('did:example:alic' as DidString, A, '6'),
  }

  const skeys = async (opts: {
    type?: NsidString
    authority?: DidString
    cursor?: string
    limit?: number
  }) =>
    (await h.space.listSpaces({ limit: 10, ...opts })).map(
      (row) => SpaceRef.parse(row.uri).skey,
    )

  beforeAll(async () => {
    await using stack = new AsyncDisposableStack()
    h = stack.use(await createSpaceTestDb())
    for (const ref of Object.values(refs)) {
      await h.space.ensureSpace(ref)
    }
    await h.db.db
      .updateTable('space')
      .set({ deletedAt: new Date().toISOString() })
      .where('uri', '=', refs[4].toString())
      .execute()
    const cleanup = stack.move()
    return () => cleanup.disposeAsync()
  })

  it('space keeps type, derives authority from the uri', () => {
    const columns = h.sqlite
      .prepare('pragma table_info(space)')
      .all()
      .map((row) => (row as { name: string }).name)
    expect(columns).not.toContain('authority')
    const { sql } = h.sqlite
      .prepare(`select sql from sqlite_master where name = 'space_type_idx'`)
      .get() as { sql: string }
    expect(sql).toMatch(/\("type", "uri"\) where "deletedAt" is null/)
  })

  it('reads each filter through an index', async () => {
    const planOf = async (opts: Parameters<typeof skeys>[0]) => {
      await skeys(opts)
      return h.plan(lastQueryOn(h.queries, 'space'))
    }
    expectIndexed(await planOf({}), /sqlite_autoindex_space_1/)
    expectIndexed(
      await planOf({ authority: ALICE }),
      /sqlite_autoindex_space_1 \(uri>\? AND uri<\?\)/,
    )
    expectIndexed(await planOf({ type: A }), /space_type_idx \(type=\?/)
    expectIndexed(
      await planOf({ type: A, authority: ALICE }),
      /space_type_idx \(type=\? AND uri>\? AND uri<\?\)/,
    )
  })

  it('filters by authority and type, leaving out tombstones', async () => {
    expect(await skeys({ authority: ALICE })).toEqual(['1', '2', '3'])
    expect(await skeys({ type: A })).toEqual(['6', '1', '2', '5'])
    expect(await skeys({ type: A, authority: ALICE })).toEqual(['1', '2'])
  })

  it('pages through an authority with the cursor', async () => {
    const paged: string[] = []
    let cursor: string | undefined
    for (;;) {
      const page = await h.space.listSpaces({
        limit: 1,
        authority: ALICE,
        cursor,
      })
      if (page.length === 0) break
      paged.push(SpaceRef.parse(page[0].uri).skey)
      cursor = page[0].uri
    }
    expect(paged).toEqual(['1', '2', '3'])
  })

  it('seeks to the cursor within an authority', async () => {
    await skeys({ authority: ALICE, cursor: refs[1].toString() })
    expect(countOf(lastQueryOn(h.queries, 'space'), '"space"."uri" > ?')).toBe(
      1,
    )
    await skeys({ type: A, authority: ALICE, cursor: refs[1].toString() })
    expect(countOf(lastQueryOn(h.queries, 'space'), '"space"."uri" > ?')).toBe(
      1,
    )
  })

  it('lists a re-created space again', async () => {
    await h.space.ensureSpace(refs[4])
    expect(await skeys({ type: A, authority: ALICE })).toEqual(['1', '2', '4'])
  })
})

describe('listRepoOps', () => {
  let h: SpaceTestDb
  const ref = new SpaceRef(SPACE_DID, TYPE, 'ops')
  const space = ref.toString()
  const revs: string[] = []

  const list = (opts: {
    limit?: number
    since?: string
    cursor?: { rev: string; idx: number }
  }) => h.space.listRepoOps(space, { limit: 10, ...opts })

  beforeAll(async () => {
    await using stack = new AsyncDisposableStack()
    h = stack.use(await createSpaceTestDb())
    const commit1 = await putRecords(h, ref, [
      [FOO, 'a'],
      [FOO, 'b'],
    ])
    const record = { $type: FOO, rkey: 'a', updated: true }
    const cid = await cidForCbor(encode(record))
    const commit2 = await h.transact((txn) =>
      txn.applyWrites(ref, [
        {
          action: WriteOpAction.Update,
          uri: ref.recordUri(txn.did, FOO, 'a'),
          cid,
          record,
          blobs: [],
        },
      ]),
    )
    const commit3 = await putRecords(h, ref, [[FOO, 'c']])
    revs.push(commit1!.rev, commit2!.rev, commit3!.rev)
    const cleanup = stack.move()
    return () => cleanup.disposeAsync()
  })

  it('the oplog keeps only what it serves', () => {
    const columns = h.sqlite
      .prepare('pragma table_info(space_record_oplog)')
      .all()
      .map((row) => (row as { name: string }).name)
    expect(columns).toEqual([
      'space',
      'rev',
      'idx',
      'collection',
      'rkey',
      'cid',
      'prev',
    ])
  })

  it('seeks to the cursor and joins records by path', async () => {
    await list({ cursor: { rev: revs[0], idx: 0 } })
    const lines = h.plan(lastQueryOn(h.queries, 'space_record_oplog'))
    expectIndexed(
      lines,
      /sqlite_autoindex_space_record_oplog_1 \(space=\? AND \(rev,idx\)>\(\?,\?\)\)/,
    )
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /space_record_path_idx \(space=\? AND collection=\? AND rkey=\?\)/,
        ),
      ]),
    )
  })

  it('serves values only for ops that are still current', async () => {
    const ops = await list({})
    expect(ops.map((op) => [op.rev, op.idx, op.rkey])).toEqual([
      [revs[0], 0, 'a'],
      [revs[0], 1, 'b'],
      [revs[1], 0, 'a'],
      [revs[2], 0, 'c'],
    ])
    expect(ops.map((op) => op.value !== undefined)).toEqual([
      false,
      true,
      true,
      true,
    ])
  })

  it('pages from the cursor, within and across commits', async () => {
    const first = await list({ cursor: { rev: revs[0], idx: 0 } })
    expect(first.map((op) => op.rkey)).toEqual(['b', 'a', 'c'])

    const paged: string[] = []
    let cursor: { rev: string; idx: number } | undefined
    for (;;) {
      const [op] = await list({ limit: 1, cursor })
      if (!op) break
      paged.push(`${op.rev}/${op.idx}`)
      cursor = { rev: op.rev, idx: op.idx }
    }
    expect(paged).toEqual([
      `${revs[0]}/0`,
      `${revs[0]}/1`,
      `${revs[1]}/0`,
      `${revs[2]}/0`,
    ])
  })

  it('seeks from whichever of since and cursor is later', async () => {
    const TUPLE =
      '("space_record_oplog"."rev", "space_record_oplog"."idx") > (?, ?)'
    const SINCE = '"space_record_oplog"."rev" > ?'
    const bounds = async (opts: Parameters<typeof list>[0]) => {
      await list(opts)
      const q = lastQueryOn(h.queries, 'space_record_oplog')
      return { tuple: countOf(q, TUPLE), since: countOf(q, SINCE) }
    }
    // As lex-space's syncRepo pages: since stays put while the cursor advances.
    expect(
      await bounds({ since: revs[0], cursor: { rev: revs[1], idx: 0 } }),
    ).toEqual({ tuple: 1, since: 0 })
    expect(
      await bounds({ since: revs[1], cursor: { rev: revs[0], idx: 0 } }),
    ).toEqual({ tuple: 0, since: 1 })
    expect(
      await bounds({ since: revs[0], cursor: { rev: revs[0], idx: 0 } }),
    ).toEqual({ tuple: 0, since: 1 })
  })

  it('applies whichever of since and cursor is later', async () => {
    const after = async (opts: Parameters<typeof list>[0]) =>
      (await list(opts)).map((op) => op.rev)
    expect(
      await after({ since: revs[1], cursor: { rev: revs[0], idx: 0 } }),
    ).toEqual([revs[2]])
    expect(
      await after({ since: revs[0], cursor: { rev: revs[1], idx: 0 } }),
    ).toEqual([revs[2]])
  })
})

describe('isBlobInSpace', () => {
  let h: SpaceTestDb
  const ref = new SpaceRef(SPACE_DID, TYPE, 'abc')
  const longerSkey = new SpaceRef(SPACE_DID, TYPE, 'abcd')
  const otherType = new SpaceRef(
    SPACE_DID,
    'com.example.groupX' as NsidString,
    'abc',
  )
  const BLOB = 'bafyblob'

  beforeAll(async () => {
    await using stack = new AsyncDisposableStack()
    h = stack.use(await createSpaceTestDb())
    await putRecords(h, ref, [[FOO, 'a']])
    await h.db.db
      .insertInto('space_record_blob')
      .values({
        blobCid: BLOB,
        recordUri: ref.recordUri(h.space.did, FOO, 'a').toString(),
      })
      .execute()
    const cleanup = stack.move()
    return () => cleanup.disposeAsync()
  })

  it('is a single covering lookup', async () => {
    await h.space.isBlobInSpace(ref.toString(), BLOB)
    const q = lastQueryOn(h.queries, 'space_record_blob')
    expectIndexed(
      h.plan(q),
      /COVERING INDEX sqlite_autoindex_space_record_blob_1 \(blobCid=\? AND recordUri>\? AND recordUri<\?\)/,
    )
    expect(q.sql).toMatch(/limit/i)
  })

  // A link can outlive its record (a batch that creates and then deletes it).
  // The blob is in the space only while a record there references it.
  it('ignores a link whose record is gone', async () => {
    await h.db.db
      .insertInto('space_record_blob')
      .values({
        blobCid: 'bafyorphan',
        recordUri: ref.recordUri(h.space.did, FOO, 'gone').toString(),
      })
      .execute()
    expect(await h.space.isBlobInSpace(ref.toString(), 'bafyorphan')).toBe(
      false,
    )
  })

  it('finds the blob only in its own space', async () => {
    expect(await h.space.isBlobInSpace(ref.toString(), BLOB)).toBe(true)
    expect(await h.space.isBlobInSpace(longerSkey.toString(), BLOB)).toBe(false)
    expect(await h.space.isBlobInSpace(otherType.toString(), BLOB)).toBe(false)
    expect(await h.space.isBlobInSpace(ref.toString(), 'bafyother')).toBe(false)
  })
})

// SQLite binds at most 32766 variables per statement.
describe('batches past the SQL variable limit', () => {
  let h: SpaceTestDb
  const ref = new SpaceRef(SPACE_DID, TYPE, 'big')
  const space = ref.toString()
  const N = 33_000
  let blobX: string
  let blobY: string

  const uriAt = (i: number) =>
    ref.recordUri(h.space.did, FOO, `r${i}`).toString()

  const MID = 20_000
  const seed = (opts: { records: boolean; linkY?: boolean }) => {
    const now = new Date().toISOString()
    const insertBlob = h.sqlite.prepare(
      `insert into blob (cid, mimeType, size, createdAt) values (?, 'image/png', 1, ?)`,
    )
    const insertRecord = h.sqlite.prepare(
      `insert into space_record (uri, space, collection, rkey, cid, value, repoRev, indexedAt) values (?, ?, ?, ?, 'bafyrecord', x'a0', 'rev', ?)`,
    )
    const insertLink = h.sqlite.prepare(
      `insert into space_record_blob (blobCid, recordUri) values (?, ?)`,
    )
    h.sqlite.transaction(() => {
      insertBlob.run(blobX, now)
      insertBlob.run(blobY, now)
      for (let i = 0; i < N; i++) {
        if (opts.records) insertRecord.run(uriAt(i), space, FOO, `r${i}`, now)
        insertLink.run(blobX, uriAt(i))
        // Mid-batch, so its link is dereferenced in a middle chunk.
        if (opts.linkY && i === MID) insertLink.run(blobY, uriAt(i))
      }
    })()
  }

  const blobs = () =>
    h.sqlite
      .prepare('select cid from blob order by cid')
      .all()
      .map((row) => (row as { cid: string }).cid)
  const linkCount = () =>
    (
      h.sqlite.prepare('select count(*) as n from space_record_blob').get() as {
        n: number
      }
    ).n

  beforeAll(async () => {
    blobX = (await cidForCbor(encode({ blob: 'x' }))).toString()
    blobY = (await cidForCbor(encode({ blob: 'y' }))).toString()
  })

  beforeEach(async () => {
    const db = await createSpaceTestDb()
    h = db
    return () => db[Symbol.asyncDispose]()
  })

  it('deleteSpaceBlobs cleans up a blob linked from 33,000 records', async () => {
    // Y is also linked from one space record and from the public repo, so it stays.
    seed({ records: true, linkY: true })
    const { before } = h.sqlite
      .prepare(
        `select count(*) as before from space_record_blob where rowid < (select rowid from space_record_blob where blobCid = ?)`,
      )
      .get(blobY) as { before: number }
    expect(before).toBe(MID + 1)
    h.sqlite
      .prepare(`insert into record_blob (blobCid, recordUri) values (?, ?)`)
      .run(blobY, `at://${h.space.did}/com.example.post/1`)

    await h.transact((txn) => txn.blob.deleteSpaceBlobs(space))

    expect(linkCount()).toBe(0)
    expect(blobs()).toEqual([blobY])
    expect(h.deletedFromBlobstore).toContain(blobX)
    expect(h.deletedFromBlobstore).not.toContain(blobY)
  })

  it('deleteDereferencedSpaceBlobs handles 33,000 deletes', async () => {
    seed({ records: false })
    const writes = Array.from({ length: N }, (_, i) => ({
      action: WriteOpAction.Delete as const,
      uri: new AtUri(uriAt(i)),
    }))

    await h.transact((txn) => txn.blob.deleteDereferencedSpaceBlobs(writes))

    expect(linkCount()).toBe(0)
    expect(blobs()).toEqual([blobY])
  })

  it('applyWrites commits 5,000 creates', async () => {
    const paths: [string, string][] = Array.from({ length: 5_000 }, (_, i) => [
      FOO,
      `r${i}`,
    ])
    const commit = await putRecords(h, ref, paths)
    const idxs = h.sqlite
      .prepare(
        'select idx from space_record_oplog where space = ? and rev = ? order by idx',
      )
      .all(space, commit!.rev)
      .map((row) => (row as { idx: number }).idx)
    expect(idxs).toEqual(Array.from({ length: 5_000 }, (_, i) => i))
  })
})
