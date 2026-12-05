import { Timestamp } from '@bufbuild/protobuf'
import type { ServiceImpl } from '@connectrpc/connect'
import { sql } from 'kysely'
import * as ui8 from 'uint8arrays'
import { keyBy } from '@atproto/common'
import { l } from '@atproto/lex-schema'
import { AtUri } from '@atproto/syntax'
import { app, chat, com } from '../../../lexicons/index.js'
import { dataplaneLogger } from '../../../logger.js'
import type { Service } from '../../../proto/bsky_connect.js'
import {
  OpThread,
  PostInteractionCounts,
  PostRecordMeta,
  PostVersion,
  Record,
} from '../../../proto/bsky_pb.js'
import type { Database } from '../db/index.js'
import { resolveCanonicalOpThread } from '../op-thread.js'

export default (db: Database): Partial<ServiceImpl<typeof Service>> => ({
  getBlockRecords: getRecords(db, app.bsky.graph.block),
  getFeedGeneratorRecords: getRecords(db, app.bsky.feed.generator),
  getFollowRecords: getRecords(db, app.bsky.graph.follow),
  getLikeRecords: getRecords(db, app.bsky.feed.like),
  getListBlockRecords: getRecords(db, app.bsky.graph.listblock),
  getListItemRecords: getRecords(db, app.bsky.graph.listitem),
  getListRecords: getRecords(db, app.bsky.graph.list),
  getPostRecords: getPostRecords(db),
  getPostVersions: getPostVersions(db),
  getProfileRecords: getRecords(db, app.bsky.actor.profile),
  getRepostRecords: getRecords(db, app.bsky.feed.repost),
  getThreadGateRecords: getRecords(db, app.bsky.feed.threadgate),
  getPostgateRecords: getRecords(db, app.bsky.feed.postgate),
  getLabelerRecords: getRecords(db, app.bsky.labeler.service),
  getActorChatDeclarationRecords: getRecords(db, chat.bsky.actor.declaration),
  getNotificationDeclarationRecords: getRecords(
    db,
    app.bsky.notification.declaration,
  ),
  getGermDeclarationRecords: getRecords(db, com.germnetwork.declaration),
  getProfileLinkRecords: getRecords(db, app.bsky.actor.link),
  getStarterPackRecords: getRecords(db, app.bsky.graph.starterpack),
  getVerificationRecords: getRecords(db, app.bsky.graph.verification),
  getStatusRecords: getRecords(db, app.bsky.actor.status),
})

export const getRecords = (db: Database, ns?: l.Main<l.RecordSchema>) => {
  const collection = ns ? l.getMain(ns).$type : undefined

  return async (req: { uris: string[] }): Promise<{ records: Record[] }> => {
    const validUris = collection
      ? req.uris.filter((uri) => new AtUri(uri).collection === collection)
      : req.uris
    const res = validUris.length
      ? await db.db
          .selectFrom('record')
          .selectAll()
          .where('uri', 'in', validUris)
          .execute()
      : []
    const byUri = keyBy(res, 'uri')
    const records = req.uris.map((uri) => recordFromRow(byUri.get(uri)))
    return { records }
  }
}

type RecordRow = {
  cid?: string
  json: string
  indexedAt?: string
  editedAt?: string | null
  takedownRef?: string | null
  tags?: string[] | null
}

function recordFromRow(row?: RecordRow): Record {
  const json = row?.json ?? JSON.stringify(null)
  const createdAtRaw = new Date(JSON.parse(json)?.['createdAt'])
  const createdAt = !isNaN(createdAtRaw.getTime())
    ? Timestamp.fromDate(createdAtRaw)
    : undefined
  const indexedAt = row?.indexedAt
    ? Timestamp.fromDate(new Date(row.indexedAt))
    : undefined
  const editedAt = row?.editedAt
    ? Timestamp.fromDate(new Date(row.editedAt))
    : undefined
  const recordBytes = ui8.fromString(json, 'utf8')
  return new Record({
    record: recordBytes as Uint8Array<ArrayBuffer>,
    cid: row?.cid,
    createdAt,
    indexedAt,
    editedAt,
    sortedAt: compositeTime(createdAt, indexedAt),
    takenDown: !!row?.takedownRef,
    takedownRef: row?.takedownRef ?? undefined,
    tags: row?.tags ?? undefined,
  })
}

export function getPostVersions(db: Database) {
  return async (req: {
    uri: string
    includeInteractionCounts?: boolean
  }): Promise<{ versions: PostVersion[] }> => {
    const current = await db.db
      .selectFrom('record')
      .where('uri', '=', req.uri)
      .selectAll()
      .executeTakeFirst()
    if (!current) return { versions: [] }

    const previous = await db.db
      .selectFrom('post_version')
      .where('uri', '=', req.uri)
      .selectAll()
      .orderBy('editedAt', (ob) => ob.desc().nullsLast())
      .execute()
    const rows = [
      current,
      ...previous.map((version) => ({
        ...current,
        cid: version.cid,
        json: version.json,
        editedAt: version.editedAt,
      })),
    ]

    const countsByCid = req.includeInteractionCounts
      ? await getPostVersionCounts(
          db,
          req.uri,
          rows.map((row) => row.cid),
        )
      : undefined

    return {
      versions: rows.map((row, index) => {
        const counts = countsByCid?.get(row.cid)
        return new PostVersion({
          record: recordFromRow(row),
          version: rows.length - index - 1,
          interactionCounts: counts
            ? new PostInteractionCounts(counts)
            : undefined,
        })
      }),
    }
  }
}

async function getPostVersionCounts(db: Database, uri: string, cids: string[]) {
  const uniqueCids = [...new Set(cids)]
  const { rows } = await sql<{
    cid: string
    likes: number
    reposts: number
    replies: number
    quotes: number
    bookmarks: number
  }>`
    select
      refs.cid,
      (
        select count(*)::int from "like"
        where "like".subject = ${uri} and "like"."subjectCid" = refs.cid
      ) as likes,
      (
        select count(*)::int from repost
        where repost.subject = ${uri} and repost."subjectCid" = refs.cid
      ) as reposts,
      (
        select count(*)::int from post
        where post."replyParent" = ${uri} and post."replyParentCid" = refs.cid
          and (post."violatesThreadGate" is null or post."violatesThreadGate" = false)
      ) as replies,
      (
        select count(*)::int from quote
        where quote.subject = ${uri} and quote."subjectCid" = refs.cid
      ) as quotes,
      (
        select count(*)::int from bookmark
        where bookmark."subjectUri" = ${uri} and bookmark."subjectCid" = refs.cid
      ) as bookmarks
    from unnest(${uniqueCids}::varchar[]) as refs(cid)
  `.execute(db.db)
  return keyBy(rows, 'cid')
}

export const getPostRecords = (db: Database) => {
  const getBaseRecords = getRecords(db, app.bsky.feed.post)
  return async (req: {
    uris: string[]
    includeOpThreadMetadata?: boolean
  }): Promise<{
    records: Record[]
    meta: PostRecordMeta[]
    opThreads: OpThread[]
  }> => {
    const [{ records }, details, opThreads] = await Promise.all([
      getBaseRecords(req),
      req.uris.length
        ? db.db
            .selectFrom('post')
            .where('uri', 'in', req.uris)
            .select([
              'uri',
              'violatesThreadGate',
              'violatesEmbeddingRules',
              'hasThreadGate',
              'hasPostGate',
            ])
            .execute()
        : [],
      req.includeOpThreadMetadata ? getOpThreads(db, req.uris) : [],
    ])
    const byKey = keyBy(details, 'uri')
    const meta = req.uris.map((uri) => {
      return new PostRecordMeta({
        violatesThreadGate: !!byKey.get(uri)?.violatesThreadGate,
        violatesEmbeddingRules: !!byKey.get(uri)?.violatesEmbeddingRules,
        hasThreadGate: !!byKey.get(uri)?.hasThreadGate,
        hasPostGate: !!byKey.get(uri)?.hasPostGate,
      })
    })
    return { records, meta, opThreads }
  }
}

const getOpThreads = async (
  db: Database,
  uris: string[],
): Promise<OpThread[]> => {
  if (!uris.length) return []

  const requestedRoots = db.db
    .selectFrom('post')
    .where('uri', 'in', uris)
    .select((eb) => eb.fn.coalesce('replyRoot', 'uri').as('rootUri'))
    .distinct()

  const rows = await db.db
    .selectFrom('op_thread_reply')
    .innerJoin(
      requestedRoots.as('requested_root'),
      'requested_root.rootUri',
      'op_thread_reply.rootUri',
    )
    .select([
      'op_thread_reply.rootUri',
      'op_thread_reply.uri',
      'op_thread_reply.parentUri',
      'op_thread_reply.deletedAt',
    ])
    .execute()

  const repliesByRoot = new Map<
    string,
    { uri: string; parentUri: string; deletedAt: string | null }[]
  >()
  for (const row of rows) {
    const replies = repliesByRoot.get(row.rootUri) ?? []
    replies.push(row)
    repliesByRoot.set(row.rootUri, replies)
  }

  const opThreads: OpThread[] = []
  for (const [rootUri, replies] of repliesByRoot) {
    const opThread = resolveCanonicalOpThread(rootUri, replies)
    if (!opThread) continue

    opThreads.push(new OpThread({ rootUri, uris: opThread }))
  }

  dataplaneLogger.debug(
    { uris: uris.length, roots: repliesByRoot.size, rows: rows.length },
    'op threads resolved',
  )

  return opThreads
}

const compositeTime = (
  ts1: Timestamp | undefined,
  ts2: Timestamp | undefined,
) => {
  if (!ts1) return ts2
  if (!ts2) return ts1
  return ts1.toDate() < ts2.toDate() ? ts1 : ts2
}
