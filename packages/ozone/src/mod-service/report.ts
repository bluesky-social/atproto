import { sql } from 'kysely'
import type {
  AtUriString,
  DatetimeString,
  DidString,
  UriString,
} from '@atproto/lex-schema'
import { currentDatetimeString, isDidString } from '@atproto/lex-schema'
import { AtUri } from '@atproto/syntax'
import { InvalidRequestError } from '@atproto/xrpc-server'
import type { Database } from '../db/index.js'
import type { Report } from '../db/schema/report.js'
import { chat, com, tools } from '../lexicons/index.js'
import {
  AlreadyInTargetState,
  InvalidStateTransition,
  type ReportUpdateAction,
  handleReportUpdate,
} from '../report/handle-report-update.js'
import { getActivityMetadata } from '../report/metadata.js'
import { notifyReportActivities } from '../report/notifications.js'
import {
  CHAT_CONVO_COLLECTION,
  CHAT_MESSAGE_COLLECTION,
  type ModSubject,
} from './subject.js'

const REPORT_SUBJECT_TYPES = {
  account: com.atproto.admin.defs.repoRef.$type,
  record: com.atproto.repo.strongRef.$type,
  message: chat.bsky.convo.defs.messageRef.$type,
  conversation: chat.bsky.convo.defs.convoRef.$type,
} as const

export type ReportWithEvent = Omit<Report, 'id'> & {
  id: number
  subjectDid: DidString
  subjectUri: UriString | null
  subjectCid: string | null
  reportedBy: DidString
  comment: string | null
  meta: Record<string, string | boolean | number> | null
}

export type QueryReportsResult = {
  reports: ReportWithEvent[]
  cursor: string | undefined
}
function reportQuery(db: Database) {
  return db.db
    .selectFrom('report as r')
    .innerJoin('moderation_event as me', 'me.id', 'r.eventId')
    .where('me.action', '=', tools.ozone.moderation.defs.modEventReport.$type)
}

export async function queryReports(
  db: Database,
  params: tools.ozone.report.queryReports.$Params,
): Promise<QueryReportsResult> {
  let builder = reportQuery(db)

  if (params.queueId !== undefined) {
    builder = builder.where('r.queueId', '=', params.queueId)
  }

  builder = builder.where('r.status', '=', params.status)

  if (params.subject) {
    const isAtUri = params.subject.startsWith('at://')
    if (isAtUri) {
      const uri = new AtUri(params.subject)
      if (uri.collection === CHAT_MESSAGE_COLLECTION) {
        builder = builder
          .where('r.did', '=', uri.did)
          .where('r.subjectMessageId', '=', uri.rkey)
      } else if (uri.collection === CHAT_CONVO_COLLECTION) {
        builder = builder
          .where('r.did', '=', uri.did)
          .where('r.subjectConvoId', '=', uri.rkey)
          .where('r.subjectMessageId', 'is', null)
      } else {
        builder = builder
          .where('r.did', '=', uri.did)
          .where('r.recordPath', '=', `${uri.collection}/${uri.rkey}`)
      }
    } else if (isDidString(params.subject)) {
      builder = builder
        .where('r.did', '=', params.subject)
        .where('r.recordPath', '=', '')
        .where('r.subjectMessageId', 'is', null)
        .where('r.subjectConvoId', 'is', null)
    } else {
      throw new Error('Subject must be a DID or an AT-URI')
    }
  }

  if (params.did) {
    builder = builder.where('r.did', '=', params.did)
  }

  if (params.subjectType === 'account') {
    builder = builder
      .where('r.recordPath', '=', '')
      .where('r.subjectMessageId', 'is', null)
      .where('r.subjectConvoId', 'is', null)
  } else if (params.subjectType === 'record') {
    builder = builder.where('r.recordPath', '!=', '')
  } else if (params.subjectType === 'message') {
    builder = builder.where('r.subjectMessageId', 'is not', null)
  } else if (params.subjectType === 'conversation') {
    builder = builder
      .where('r.subjectConvoId', 'is not', null)
      .where('r.subjectMessageId', 'is', null)
  }

  if (params.collections?.length) {
    // Filter by collection prefix on recordPath (uses text_pattern_ops index)
    const collectionConditions = params.collections.map(
      (collection) => sql`r."recordPath" LIKE ${`${collection}/%`}`,
    )
    builder = builder.where(
      sql<boolean>`(${sql.join(collectionConditions, sql` OR `)})`,
    )
  }

  if (params.reportTypes?.length) {
    builder = builder.where('r.reportType', 'in', params.reportTypes)
  }

  if (params.isMuted !== undefined) {
    builder = builder.where('r.isMuted', '=', params.isMuted)
  }

  if (params.reportedAfter) {
    builder = builder.where('r.createdAt', '>', params.reportedAfter)
  }

  if (params.reportedBefore) {
    builder = builder.where('r.createdAt', '<', params.reportedBefore)
  }

  if (params.assignedTo) {
    builder = builder.where('r.assignedTo', '=', params.assignedTo)
  }

  const sortField = params.sortField ?? 'createdAt'
  const sortDirection = params.sortDirection ?? 'desc'

  builder = builder
    .orderBy(
      sortField === 'updatedAt' ? 'r.updatedAt' : 'r.createdAt',
      sortDirection,
    )
    // Keep the tie-breaker aligned with the primary sort for consistent keyset pagination and index scans.
    .orderBy('r.id', sortDirection)

  const limit = params.limit ?? 50
  if (params.cursor) {
    const [sortValue, id] = params.cursor.split('::')
    const sortCol = sortField === 'updatedAt' ? 'r.updatedAt' : 'r.createdAt'
    if (sortDirection === 'desc') {
      builder = builder.where(sql<boolean>`(
        ${sql.ref(sortCol)} < ${sortValue}
        OR (${sql.ref(sortCol)} = ${sortValue} AND r.id < ${Number(id)})
      )`)
    } else {
      builder = builder.where(sql<boolean>`(
        ${sql.ref(sortCol)} > ${sortValue}
        OR (${sql.ref(sortCol)} = ${sortValue} AND r.id > ${Number(id)})
      )`)
    }
  }

  const finalQuery = builder
    .selectAll('r')
    .select([
      'me.subjectDid',
      'me.subjectUri',
      'me.subjectCid',
      'me.createdBy as reportedBy',
      'me.comment',
      'me.meta',
    ])
    .limit(limit + 1)

  const reports = await finalQuery.execute()

  let cursor: string | undefined
  const hasMore = reports.length > limit
  if (hasMore) {
    const last = reports[limit - 1]
    const sortValue =
      sortField === 'updatedAt' ? last.updatedAt : last.createdAt
    cursor = `${sortValue}::${last.id}`
  }

  const reportsToReturn = hasMore ? reports.slice(0, limit) : reports

  return {
    reports: reportsToReturn,
    cursor,
  }
}

export async function getReportById(
  db: Database,
  id: number,
): Promise<ReportWithEvent | undefined> {
  return reportQuery(db)
    .where('r.id', '=', id)
    .selectAll('r')
    .select([
      'me.subjectDid',
      'me.subjectUri',
      'me.subjectCid',
      'me.createdBy as reportedBy',
      'me.comment',
      'me.meta',
    ])
    .executeTakeFirst()
}

export async function getReportsByIds(
  db: Database,
  ids: number[],
  signal?: AbortSignal,
): Promise<ReportWithEvent[]> {
  if (!ids.length) return []
  return reportQuery(db)
    .where('r.id', 'in', ids)
    .selectAll('r')
    .select([
      'me.subjectDid',
      'me.subjectUri',
      'me.subjectCid',
      'me.createdBy as reportedBy',
      'me.comment',
      'me.meta',
    ])
    .execute({ signal, inflightQueryAbortStrategy: 'cancel query' })
}

export async function getLatestReport(
  db: Database,
): Promise<ReportWithEvent | undefined> {
  return reportQuery(db)
    .selectAll('r')
    .select([
      'me.subjectDid',
      'me.subjectUri',
      'me.subjectCid',
      'me.createdBy as reportedBy',
      'me.comment',
      'me.meta',
    ])
    .orderBy('r.id', 'desc')
    .limit(1)
    .executeTakeFirst()
}

export type FindReportsForSubjectParams = {
  /**
   * The DID of the subject for which to find reports.
   */
  subjectDid: DidString
  /**
   * The URI of the subject for which to find reports. If not provided, will match repo-level subjects.
   */
  subjectUri?: AtUriString | null
  /** Conversation containing a message subject, when known. */
  messageConvoId?: string
  /**
   * The IDs of the reports to include. If not provided, all reports are considered.
   */
  reportIds?: number[]
  /**
   * The types of reports to include. If not provided, all types are considered.
   */
  reportTypes?: string[]
  /**
   * The types of reports to exclude. If not provided, no types are excluded.
   */
  excludedReportTypes?: string[]
  /**
   * Whether to target all reports for the subject.
   */
  targetAll?: boolean
  /**
   * Whether to target all reports owned by the subject DID.
   */
  includeAllOwned?: boolean
  /**
   * Additional exact subjects to include alongside the current subject. Mutually exclusive with subjects.
   */
  subjects?: ModSubject[]
  /**
   * Additional subject types to include in report targeting. Mutually exclusive with subjects.
   */
  subjectTypes?: tools.ozone.moderation.emitEvent.ReportAction['subjectTypes']
  /**
   * Allow explicit IDs to select records owned by an account subject.
   * Broad selectors expand only to listed subjects or includeAllOwned.
   */
  includeOwnedRecordIds?: boolean
  /**
   * Whether to lock the selected reports for update.
   */
  lockForUpdate?: boolean
  /**
   * Whether to protect active reviews from being included.
   */
  protectActiveReview?: boolean
}

export type ReportResult = {
  id: number
  eventId: number
  queueId: number | null
  queuedAt: DatetimeString | null
  actionEventIds: number[] | null
  actionNote: string | null
  subjectConvoId: string | null
  isMuted: boolean
  status: string
  reportType: string
  createdAt: DatetimeString
  updatedAt: DatetimeString
}

export async function findReportsForSubject(
  db: Database,
  params: FindReportsForSubjectParams,
): Promise<ReportResult[]> {
  let builder = reportQuery(db)
    .where('r.did', '=', params.subjectDid)
    .where('me.subjectDid', '=', params.subjectDid)

  if (!params.includeAllOwned) {
    const uri = params.subjectUri ? new AtUri(params.subjectUri) : null
    builder = builder.where((eb) => {
      const account = eb.and([
        eb('r.recordPath', '=', ''),
        eb('r.subjectMessageId', 'is', null),
        eb('r.subjectConvoId', 'is', null),
      ])
      const current = uri
        ? uri.collection === CHAT_MESSAGE_COLLECTION
          ? eb.and([
              eb('r.subjectMessageId', '=', uri.rkey),
              ...(params.messageConvoId !== undefined
                ? [
                    params.messageConvoId
                      ? eb('r.subjectConvoId', '=', params.messageConvoId)
                      : eb.or([
                          eb('r.subjectConvoId', 'is', null),
                          eb('r.subjectConvoId', '=', ''),
                        ]),
                  ]
                : []),
            ])
          : uri.collection === CHAT_CONVO_COLLECTION
            ? eb.and([
                eb('r.subjectConvoId', '=', uri.rkey),
                eb('r.subjectMessageId', 'is', null),
              ])
            : eb('r.recordPath', '=', `${uri.collection}/${uri.rkey}`)
        : eb.or([
            account,
            ...(params.includeOwnedRecordIds && params.reportIds?.length
              ? [
                  eb.and([
                    eb('r.id', 'in', params.reportIds),
                    eb('me.subjectType', '=', com.atproto.repo.strongRef.$type),
                    eb('r.recordPath', '!=', ''),
                  ]),
                ]
              : []),
          ])
      return eb.or([
        current,
        ...(params.subjectTypes?.length
          ? [
              eb(
                'me.subjectType',
                'in',
                params.subjectTypes.map((type) => REPORT_SUBJECT_TYPES[type]),
              ),
            ]
          : []),
        ...(params.subjects ?? []).map((target) => {
          if (target.isRepo()) return account
          if (target.isRecord()) {
            return eb.and([
              eb('me.subjectType', '=', com.atproto.repo.strongRef.$type),
              eb('r.recordPath', '=', target.recordPath),
            ])
          }
          if (target.isMessage()) {
            return eb.and([
              eb('me.subjectType', '=', chat.bsky.convo.defs.messageRef.$type),
              eb('r.subjectMessageId', '=', target.messageId),
              target.convoId
                ? eb('r.subjectConvoId', '=', target.convoId)
                : eb.or([
                    eb('r.subjectConvoId', 'is', null),
                    eb('r.subjectConvoId', '=', ''),
                  ]),
            ])
          }
          return eb.and([
            eb('me.subjectType', '=', chat.bsky.convo.defs.convoRef.$type),
            eb('r.subjectConvoId', '=', target.convoId ?? ''),
            eb('r.subjectMessageId', 'is', null),
          ])
        }),
      ])
    })
  }

  if (params.protectActiveReview) {
    const explicitIds = params.reportIds ?? []
    const reportTypes = params.reportTypes ?? []
    if (!explicitIds.length && !params.targetAll && !reportTypes.length) {
      return []
    }
    builder = builder.where('r.status', '!=', 'closed').where((eb) =>
      eb.or([
        ...(explicitIds.length ? [eb('r.id', 'in', explicitIds)] : []),
        ...(params.targetAll || reportTypes.length
          ? [
              eb.and([
                eb('r.status', 'not in', ['assigned', 'escalated']),
                eb.not(
                  eb.exists(
                    eb
                      .selectFrom('moderator_assignment as ma')
                      .select('ma.reportId')
                      .whereRef('ma.reportId', '=', 'r.id')
                      .where('ma.endAt', 'is', null)
                      // @NOTE Keep the lookup correlated instead of hashing all assignments.
                      .offset(0),
                  ),
                ),
                ...(params.targetAll
                  ? []
                  : [eb('r.reportType', 'in', reportTypes)]),
              ]),
            ]
          : []),
      ]),
    )
  } else if (params.targetAll) {
    // Target all open/escalated reports on the subject
    builder = builder.where('r.status', 'not in', ['closed'])
  } else if (params.reportIds?.length) {
    // Target specific report IDs — still enforce state transition rules
    builder = builder
      .where('r.id', 'in', params.reportIds)
      .where('r.status', 'not in', ['closed'])
  } else if (params.reportTypes?.length) {
    // Target reports matching specific report types
    builder = builder
      .where('r.reportType', 'in', params.reportTypes)
      .where('r.status', 'not in', ['closed'])
  } else {
    // No targeting criteria provided
    return []
  }

  if (params.excludedReportTypes?.length) {
    builder = builder.where(
      'r.reportType',
      'not in',
      params.excludedReportTypes,
    )
  }

  let query = builder.selectAll('r')
  if (params.lockForUpdate) {
    query = query.orderBy('r.id').forUpdate('r')
  }

  const reports = await query.execute()

  return reports
}

export type CloseReportsForSubjectParams = {
  db: Database
  inboxStartAt?: DatetimeString
  inboxPushEnabled?: boolean
  subjectDid: DidString
  subjectUri: string | null
  includeAllOwned?: boolean
  reportId?: number
  reportTypes?: string[]
  excludedReportTypes?: string[]
  actionEventId?: number
  internalNote?: string
  isAutomated: boolean
  meta?: Record<string, unknown>
  createdBy: DidString
}

export type CloseReportsResult = {
  closedCount: number
  reportIds: number[]
}

/**
 * Closes eligible reports matching the subject and report type filters.
 * Active reviews are preserved unless explicitly targeted by reportId.
 * Reports whose current status doesn't permit a transition to closed are
 * skipped silently. An existing moderation event can be linked to each closure.
 */
export async function closeReportsForSubject(
  params: CloseReportsForSubjectParams,
): Promise<CloseReportsResult> {
  const {
    db,
    subjectDid,
    subjectUri,
    reportTypes,
    internalNote,
    isAutomated,
    createdBy,
  } = params

  const metadata = getActivityMetadata(params.meta)

  return db.transaction(async (dbTxn) => {
    const uri = subjectUri ? new AtUri(subjectUri) : null
    let messageConvoId: string | undefined
    if (
      !params.includeAllOwned &&
      uri?.collection === CHAT_MESSAGE_COLLECTION &&
      params.reportId !== undefined
    ) {
      // @NOTE Synthetic message URIs omit the conversation ID. Use the
      // explicitly selected report to scope the other matching reports.
      const current = await dbTxn.db
        .selectFrom('report')
        .select('subjectConvoId')
        .where('id', '=', params.reportId)
        .where('did', '=', subjectDid)
        .where('subjectMessageId', '=', uri.rkey)
        .executeTakeFirst()
      if (!current) {
        throw new InvalidRequestError('reportId must match the message subject')
      }
      messageConvoId = current.subjectConvoId ?? ''
    }
    if (params.actionEventId !== undefined) {
      const event = await dbTxn.db
        .selectFrom('moderation_event')
        .select([
          'action',
          'subjectDid',
          'subjectType',
          'subjectUri',
          'subjectMessageId',
          'subjectConvoId',
        ])
        .where('id', '=', params.actionEventId)
        .executeTakeFirst()
      const accountEvent =
        event?.subjectType === com.atproto.admin.defs.repoRef.$type
      const exactRecordEvent =
        !params.includeAllOwned &&
        uri &&
        uri.collection !== CHAT_MESSAGE_COLLECTION &&
        uri.collection !== CHAT_CONVO_COLLECTION &&
        event?.subjectType === com.atproto.repo.strongRef.$type &&
        event.subjectUri === subjectUri
      const exactMessageEvent =
        !params.includeAllOwned &&
        uri?.collection === CHAT_MESSAGE_COLLECTION &&
        event?.subjectType === chat.bsky.convo.defs.messageRef.$type &&
        event.subjectMessageId === uri.rkey
      const exactConvoEvent =
        !params.includeAllOwned &&
        uri?.collection === CHAT_CONVO_COLLECTION &&
        event?.subjectType === chat.bsky.convo.defs.convoRef.$type &&
        event.subjectConvoId === uri.rkey
      if (
        !event ||
        event.subjectDid !== subjectDid ||
        (!accountEvent &&
          !exactRecordEvent &&
          !exactMessageEvent &&
          !exactConvoEvent) ||
        handleReportUpdate('open', { type: 'event', eventType: event.action })
          .nextStatus !== 'closed'
      ) {
        throw new InvalidRequestError(
          'actionEventId must reference a report-closing event on the subject or its owning account',
        )
      }
      if (exactMessageEvent) {
        if (
          messageConvoId !== undefined &&
          messageConvoId !== (event.subjectConvoId ?? '')
        ) {
          throw new InvalidRequestError(
            'reportId and actionEventId must target the same message',
          )
        }
        messageConvoId = event.subjectConvoId ?? ''
      }
    }
    const matchingReports = await findReportsForSubject(dbTxn, {
      subjectDid,
      subjectUri: subjectUri as AtUriString,
      messageConvoId,
      includeAllOwned: params.includeAllOwned,
      reportIds: params.reportId !== undefined ? [params.reportId] : undefined,
      reportTypes: reportTypes?.length ? reportTypes : undefined,
      excludedReportTypes: params.excludedReportTypes,
      targetAll: !reportTypes?.length,
      lockForUpdate: true,
      protectActiveReview: true,
    })

    const validUpdates: {
      id: number
      previousStatus: string
      reportType: string
    }[] = []
    for (const report of matchingReports) {
      // Synthetic message URIs omit the conversation ID; keep the link scoped
      // to the conversation identified by the action event.
      if (
        messageConvoId !== undefined &&
        (report.subjectConvoId ?? '') !== messageConvoId
      ) {
        continue
      }
      try {
        const result = handleReportUpdate(report.status, {
          type: 'activity',
          activityType: 'closeActivity',
        })
        if (result.nextStatus && result.activity) {
          validUpdates.push({
            id: report.id,
            previousStatus: result.activity.previousStatus,
            reportType: report.reportType,
          })
        }
      } catch (err) {
        if (
          err instanceof AlreadyInTargetState ||
          err instanceof InvalidStateTransition
        ) {
          continue
        }
        throw err
      }
    }

    if (!validUpdates.length) {
      return { closedCount: 0, reportIds: [] }
    }

    const now = currentDatetimeString()
    const updateIds = validUpdates.map((u) => u.id)

    for (let offset = 0; offset < validUpdates.length; offset += 500) {
      const batch = validUpdates.slice(offset, offset + 500)
      await dbTxn.db
        .updateTable('report')
        .set({
          status: 'closed',
          updatedAt: now,
          closedAt: now,
          ...(params.actionEventId !== undefined && {
            actionEventIds: sql`CASE WHEN "actionEventIds" ->> -1 = ${String(params.actionEventId)} THEN "actionEventIds" ELSE COALESCE("actionEventIds", '[]'::jsonb) || ${JSON.stringify(params.actionEventId)}::jsonb END`,
          }),
        })
        .where(
          'id',
          'in',
          batch.map((u) => u.id),
        )
        .execute()

      const activities = await dbTxn.db
        .insertInto('report_activity')
        .values(
          batch.map((u) => ({
            reportId: u.id,
            activityType: 'closeActivity',
            previousStatus: u.previousStatus,
            internalNote: internalNote ?? null,
            publicNote: null,
            meta:
              params.actionEventId !== undefined
                ? {
                    ...metadata,
                    resolution: 'linked',
                    actionEventId: params.actionEventId,
                  }
                : u.reportType === tools.ozone.report.defs.ReasonAppeal
                  ? {
                      ...metadata,
                      resolution: 'noAction',
                      appealOutcome: 'denied',
                    }
                  : { ...metadata, resolution: 'noAction' },
            isAutomated,
            createdBy,
            createdAt: now,
          })),
        )
        .returning(['id', 'reportId', 'activityType', 'createdAt'])
        .execute()

      await notifyReportActivities(
        dbTxn,
        activities.map((activity) => ({
          reportId: activity.reportId,
          activityId: activity.id,
          activityType: activity.activityType,
          createdAt: activity.createdAt,
        })),
        params.inboxStartAt,
        params.inboxPushEnabled,
      )
    }

    return { closedCount: validUpdates.length, reportIds: updateIds }
  })
}

export type ProcessReportActionParams = {
  db: Database
  inboxStartAt?: DatetimeString
  inboxPushEnabled?: boolean
  reportAction: tools.ozone.moderation.emitEvent.ReportAction
  subjects?: ModSubject[]
  metadata?: Record<string, unknown>
  subjectDid: DidString
  subjectUri: string | null
  subjectType: string
  messageConvoId?: string
  eventId: number
  eventType: string
  scheduledActionId?: number
  createdBy: DidString
}

async function processEmailReportAction(
  db: Database,
  reportAction: ProcessReportActionParams['reportAction'],
  subjectDid: DidString,
  eventId: number,
): Promise<number> {
  if (
    !reportAction.ids?.length ||
    reportAction.types?.length ||
    reportAction.all
  ) {
    return 0
  }

  const reportIds = [...new Set(reportAction.ids)]
  // Email events target a repo DID even when the associated report is
  // record-level; the explicit report IDs disambiguate reports on that repo.
  const matchingReports = await reportQuery(db)
    .where('r.did', '=', subjectDid)
    .where('r.id', 'in', reportIds)
    .select('r.id')
    .execute()

  const foundIds = new Set(matchingReports.map((report) => report.id))
  if (!foundIds.size) {
    throw new Error(
      'No matching reports found for the specified report IDs on this subject',
    )
  }

  const missingIds = reportIds.filter((id) => !foundIds.has(id))
  if (missingIds.length) {
    throw new Error(
      `Report IDs ${missingIds.join(', ')} do not exist or do not belong to this subject`,
    )
  }

  // Email events are supplemental report history; they must not reopen or
  // otherwise change the status of reports that were already actioned.
  await db.db
    .updateTable('report')
    .set({
      actionEventIds: sql`COALESCE("actionEventIds", '[]'::jsonb) || ${JSON.stringify(eventId)}::jsonb`,
    })
    .where('id', 'in', reportIds)
    .execute()

  return matchingReports.length
}

/**
 * Apply the report action to the matching reports.
 * Returns the number of reports successfully updated.
 *
 * Validates and processes a report action by:
 * 1. Finding matching reports based on targeting criteria
 * 2. Validating that specified report IDs exist and belong to the subject
 * 3. Bulk-updating reports with the action event ID, note, and status
 * 4. Bulk-inserting a report_activity row for each updated report
 *
 * Email events only associate explicit report IDs and do not change report
 * status or create report activities.
 *
 * @throws InvalidRequestError if validation fails
 */
export async function processReportAction(
  params: ProcessReportActionParams,
): Promise<number> {
  const {
    db,
    reportAction,
    subjectDid,
    subjectUri,
    eventId,
    eventType,
    scheduledActionId,
    createdBy,
  } = params

  if (eventType === tools.ozone.moderation.defs.modEventEmail.$type) {
    return processEmailReportAction(db, reportAction, subjectDid, eventId)
  }

  const isScheduledTakedown =
    scheduledActionId !== undefined &&
    eventType === tools.ozone.moderation.defs.scheduleTakedownEvent.$type
  const update: ReportUpdateAction = {
    type: 'event',
    eventType,
    scheduledActionId,
  }
  const closesReports =
    handleReportUpdate('open', update).nextStatus === 'closed'
  // @NOTE Explicit IDs preserve deliberate review actions; broad closure must
  // not interrupt assigned or escalated reports. Lock targets until commit.
  const matchingReports = await findReportsForSubject(db, {
    subjectDid,
    subjectUri: subjectUri as AtUriString,
    messageConvoId: params.messageConvoId,
    reportIds: reportAction.ids,
    reportTypes: reportAction.types,
    targetAll: reportAction.all || reportAction.allOwned,
    includeAllOwned: reportAction.allOwned,
    subjects: params.subjects,
    subjectTypes: reportAction.subjectTypes,
    includeOwnedRecordIds:
      closesReports &&
      !isScheduledTakedown &&
      params.subjectType === com.atproto.admin.defs.repoRef.$type,
    // Scheduling enforcement does not resolve appeals.
    excludedReportTypes: isScheduledTakedown
      ? [tools.ozone.report.defs.ReasonAppeal]
      : undefined,
    protectActiveReview: closesReports,
    lockForUpdate: closesReports,
  })

  if (matchingReports.length === 0) {
    if (reportAction.ids?.length) {
      throw new Error(
        'No matching reports found for the specified report IDs on this subject',
      )
    }
    return 0
  }

  // Validate that all specified report IDs were found
  if (reportAction.ids?.length) {
    const foundIds = new Set(matchingReports.map((r) => r.id))
    const requestedIds = new Set(reportAction.ids)
    const missingIds = [...requestedIds].filter((id) => !foundIds.has(id))

    if (missingIds.length > 0) {
      throw new Error(
        `Report IDs ${missingIds.join(', ')} do not exist, are already closed, do not belong to this subject, or are excluded from this action`,
      )
    }
  }

  // Determine per-report transitions via the pure state machine.
  // Skip reports whose current status doesn't allow the transition.
  const validUpdates: {
    id: number
    nextStatus: string
    activityType: string
    previousStatus: string
  }[] = []

  for (const report of matchingReports) {
    try {
      const result = handleReportUpdate(report.status, update)
      if (result.nextStatus && result.activity) {
        validUpdates.push({
          id: report.id,
          nextStatus: result.nextStatus,
          activityType: result.activity.activityType,
          previousStatus: result.activity.previousStatus,
        })
      }
    } catch (err) {
      if (
        err instanceof AlreadyInTargetState ||
        err instanceof InvalidStateTransition
      ) {
        // Skip reports that can't transition — silent per design
        continue
      }
      throw err
    }
  }

  if (!validUpdates.length) {
    return 0
  }

  const now = currentDatetimeString()
  for (let offset = 0; offset < validUpdates.length; offset += 500) {
    const batch = validUpdates.slice(offset, offset + 500)
    // All transitions from this event share a target status.
    const status = batch[0].nextStatus
    await db.db
      .updateTable('report')
      .set({
        actionEventIds: sql`COALESCE("actionEventIds", '[]'::jsonb) || ${JSON.stringify(eventId)}::jsonb`,
        actionNote: reportAction.note ?? null,
        status,
        updatedAt: now,
        closedAt: status === 'closed' ? now : null,
      })
      .where(
        'id',
        'in',
        batch.map((u) => u.id),
      )
      .execute()

    const activities = await db.db
      .insertInto('report_activity')
      .values(
        batch.map((u) => ({
          reportId: u.id,
          activityType: u.activityType,
          previousStatus: u.previousStatus,
          internalNote: null,
          publicNote: reportAction.note ?? null,
          meta:
            u.activityType === 'closeActivity'
              ? {
                  ...params.metadata,
                  resolution: 'linked',
                  actionEventId: eventId,
                  ...(isScheduledTakedown && { scheduledActionId }),
                }
              : (params.metadata ?? null),
          isAutomated: reportAction.isAutomated ?? false,
          createdBy,
          createdAt: now,
        })),
      )
      .returning(['id', 'reportId', 'activityType', 'createdAt'])
      .execute()

    await notifyReportActivities(
      db,
      activities.map((activity) => ({
        reportId: activity.reportId,
        activityId: activity.id,
        activityType: activity.activityType,
        createdAt: activity.createdAt,
      })),
      params.inboxStartAt,
      params.inboxPushEnabled,
      eventId,
    )
  }

  return validUpdates.length
}
