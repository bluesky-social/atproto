import type { DatetimeString } from '@atproto/lex-schema'
import type { Database } from '../db/index.js'
import {
  appealActivityOutcome,
  appealResolutionFilter,
} from '../inbox/appeal-outcome.js'
import {
  APPEAL_REASON_TYPE,
  PUBLIC_EVENT_ACTIONS,
  REVERSE_TAKEDOWN,
} from '../inbox/appeal.js'
import { runNotificationWork } from '../inbox/notification-work.js'
import {
  type NotificationInput,
  createInboxNotifications,
} from '../inbox/notifications.js'
import { inboxHasStarted } from '../inbox/start.js'
import { com, tools } from '../lexicons/index.js'

export type NotifiableReportActivity = {
  reportId: number
  activityId: number
  activityType: string
  createdAt: DatetimeString
}

/** Snapshot report transitions for their authors; appeals use the subject section. */
export async function notifyReportActivities(
  db: Database,
  activities: NotifiableReportActivity[],
  startAt?: DatetimeString,
  pushEnabled = false,
  currentActionEventId?: number,
): Promise<void> {
  if (!inboxHasStarted(startAt)) return
  const transitions = activities.filter(
    (activity) =>
      (!startAt || activity.createdAt >= startAt) &&
      (activity.activityType === 'closeActivity' ||
        activity.activityType === 'reopenActivity'),
  )
  if (!transitions.length) return
  await runNotificationWork(db, async (txn) => {
    for (let offset = 0; offset < transitions.length; offset += 500) {
      const batch = transitions.slice(offset, offset + 500)
      // @NOTE Both sides are primary-key lookups, independent of table size.
      const reports = await txn.db
        .selectFrom('report as r')
        .innerJoin('report_activity as activity', 'activity.reportId', 'r.id')
        .innerJoin('moderation_event as e', 'e.id', 'r.eventId')
        .leftJoin('moderation_event as resolution', (join) =>
          join.on(appealResolutionFilter('r', 'activity')),
        )
        .where(
          'e.action',
          '=',
          tools.ozone.moderation.defs.modEventReport.$type,
        )
        .$if(startAt !== undefined, (qb) =>
          qb.where('r.createdAt', '>=', startAt!).where((eb) =>
            eb.or([
              eb('r.reportType', '!=', APPEAL_REASON_TYPE),
              eb.exists(
                eb
                  .selectFrom('moderation_event as action')
                  .whereRef('action.subjectDid', '=', 'e.subjectDid')
                  .where('action.subjectType', 'in', [
                    com.atproto.admin.defs.repoRef.$type,
                    com.atproto.repo.strongRef.$type,
                  ])
                  .where('action.action', 'in', [...PUBLIC_EVENT_ACTIONS])
                  .where('action.action', '!=', REVERSE_TAKEDOWN)
                  .where('action.createdAt', '>=', startAt!)
                  .where((inner) =>
                    inner.or([
                      inner(
                        'action.subjectUri',
                        '=',
                        inner.ref('e.subjectUri'),
                      ),
                      inner.and([
                        inner('action.subjectUri', 'is', null),
                        inner('e.subjectUri', 'is', null),
                      ]),
                    ]),
                  )
                  .select('action.id'),
              ),
            ]),
          ),
        )
        .where(
          'activity.id',
          'in',
          batch.map((activity) => activity.activityId),
        )
        .where('e.subjectType', 'in', [
          com.atproto.admin.defs.repoRef.$type,
          com.atproto.repo.strongRef.$type,
        ])
        .select([
          'r.id as reportId',
          'activity.id as activityId',
          'r.reportType',
          'e.createdBy',
          'e.subjectDid',
          'e.subjectUri',
          'e.subjectCid',
        ])
        .select(appealActivityOutcome('r', 'activity').as('appealOutcome'))
        .select('resolution.id as resolutionId')
        .execute()
      const byId = new Map(reports.map((report) => [report.activityId, report]))
      const notifications: NotificationInput[] = []
      const suppressPushSourceKeys = new Set<string>()
      // This lookup only considers the action in this transaction. An earlier
      // action may already have been delivered before the appeal was closed.
      const reversal =
        pushEnabled && currentActionEventId !== undefined
          ? await runNotificationWork(txn, (work) =>
              work.db
                .selectFrom('inbox_notification as n')
                .innerJoin('inbox_push_outbox as o', 'o.notificationId', 'n.id')
                .select(['n.recipientDid', 'n.target'])
                .where(
                  'n.sourceKey',
                  '=',
                  `moderation-event:${currentActionEventId}:action`,
                )
                .where('n.reason', '=', 'actionReversed')
                .where('o.state', '=', 'pending')
                .executeTakeFirst(),
            )
          : undefined
      for (const activity of batch) {
        const report = byId.get(activity.activityId)
        if (!report) continue
        const isAppeal = report.reportType === APPEAL_REASON_TYPE
        if (isAppeal && activity.activityType !== 'closeActivity') continue
        const subject =
          report.subjectUri && report.subjectCid
            ? com.atproto.repo.strongRef.$build({
                uri: report.subjectUri,
                cid: report.subjectCid,
              })
            : com.atproto.admin.defs.repoRef.$build({ did: report.subjectDid })
        const reason = isAppeal
          ? 'appealResolved'
          : activity.activityType === 'closeActivity'
            ? 'reportResolved'
            : 'reportReopened'
        notifications.push({
          recipientDid: report.createdBy,
          reason,
          target: isAppeal
            ? {
                $type: 'tools.ozone.inbox.defs#subjectRef',
                subject,
                ...(report.appealOutcome && {
                  appealOutcome: report.appealOutcome,
                }),
              }
            : {
                $type: 'tools.ozone.inbox.defs#reportRef',
                reportId: report.reportId,
                subject,
                status:
                  activity.activityType === 'closeActivity'
                    ? 'resolved'
                    : 'pending',
              },
          sourceKey: `report-activity:${activity.activityId}:${reason}`,
          createdAt: activity.createdAt,
        })
        if (
          isAppeal &&
          report.appealOutcome === 'approved' &&
          report.resolutionId === currentActionEventId &&
          reversal?.recipientDid === report.createdBy &&
          tools.ozone.inbox.defs.subjectRef.$isTypeOf(reversal.target) &&
          ((com.atproto.repo.strongRef.$isTypeOf(subject) &&
            com.atproto.repo.strongRef.$isTypeOf(reversal.target.subject) &&
            subject.uri === reversal.target.subject.uri) ||
            (com.atproto.admin.defs.repoRef.$isTypeOf(subject) &&
              com.atproto.admin.defs.repoRef.$isTypeOf(
                reversal.target.subject,
              ) &&
              subject.did === reversal.target.subject.did))
        ) {
          suppressPushSourceKeys.add(
            `report-activity:${activity.activityId}:${reason}`,
          )
        }
      }
      await createInboxNotifications(
        txn,
        notifications,
        startAt,
        pushEnabled,
        suppressPushSourceKeys,
      )
    }
  })
}
