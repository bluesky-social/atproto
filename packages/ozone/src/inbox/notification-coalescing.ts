import { type RawBuilder, type SqlBool, sql } from 'kysely'
import type { DatetimeString, DidString } from '@atproto/lex-schema'
import {
  appealActivityOutcome,
  appealResolutionFilter,
} from './appeal-outcome.js'

/** Count a linked appeal and its unread reversal as one subject update. */
export function excludeCoalescedAppeals(
  did: DidString,
  seenAt: RawBuilder<string>,
  startAt?: DatetimeString,
): RawBuilder<SqlBool> {
  // Keep each lookup correlated and bounded; a hashed subplan can otherwise
  // scan appeal and moderation history across all recipients.
  return sql<SqlBool>`
    (n.reason <> 'appealResolved' OR NOT EXISTS (
      SELECT 1
      FROM LATERAL (
        SELECT * FROM report_activity a
        WHERE a.id = CASE
          WHEN n."sourceKey" ~ '^report-activity:[1-9][0-9]{0,9}:appealResolved$'
          THEN split_part(n."sourceKey", ':', 2)::bigint END
        OFFSET 0
      ) activity
      JOIN LATERAL (
        SELECT * FROM report WHERE id = activity."reportId" OFFSET 0
      ) r ON true
      JOIN LATERAL (
        SELECT * FROM moderation_event WHERE id = CASE
          WHEN (activity.meta ->> 'actionEventId') ~ '^[1-9][0-9]{0,9}$'
          THEN (activity.meta ->> 'actionEventId')::bigint END
        OFFSET 0
      ) resolution ON ${appealResolutionFilter('r', 'activity')}
      JOIN LATERAL (
        SELECT * FROM inbox_notification
        WHERE "sourceKey" = 'moderation-event:' || resolution.id::text || ':action'
        OFFSET 0
      ) reversal ON reversal."recipientDid" = ${did}
        AND reversal.reason = 'actionReversed'
        AND reversal.section = 'subjects'
      WHERE ${appealActivityOutcome('r', 'activity')} = 'approved'
        AND reversal."createdAt" > ${seenAt}
        ${startAt ? sql`AND reversal."createdAt" >= ${startAt}` : sql``}
        AND coalesce(reversal.target->'subject'->>'uri', reversal.target->'subject'->>'did')
          = coalesce(n.target->'subject'->>'uri', n.target->'subject'->>'did')
      OFFSET 0
    ))
  `
}
