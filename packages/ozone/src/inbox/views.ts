import { sql } from 'kysely'
import {
  type DatetimeString,
  type DidString,
  currentDatetimeString,
} from '@atproto/lex-schema'
import { DEFAULT_INBOX_POLICY_URL, type InboxConfig } from '../config/config.js'
import type { Database } from '../db/index.js'
import type {
  ActionView,
  EnforcementView,
  SubjectView,
} from '../lexicons/tools/ozone/inbox/defs.js'
import { SUSPEND_LABEL, TAKEDOWN_LABEL } from '../mod-service/index.js'
import { getStatusIdentifierFromEvent } from '../mod-service/status.js'
import type { ModSubject } from '../mod-service/subject.js'
import type {
  ModerationEventRow,
  ModerationSubjectStatusRow,
} from '../mod-service/types.js'
import { publicActionType } from './action.js'
import {
  APPEALABLE_EVENT_ACTIONS,
  type AppealEligibility,
  type AppealReport,
  LABEL,
  PUBLIC_EVENT_ACTIONS,
  REVERSE_TAKEDOWN,
  TAKEDOWN,
  eventSubjectFilter,
  findAppealHistory,
  hasKnownLatestAppealable,
  subjectLabelUri,
  toAppealState,
} from './appeal.js'
import { findLatestAppealableAt } from './appealable-events.js'
import {
  type PolicyList,
  loadPolicyList,
  toActionPolicies,
} from './policies.js'
import { isRead } from './seen.js'
import { inboxHasStarted } from './start.js'

/**
 * Newest events mapped into the action history. The totals query supplies the
 * exact count and first-action date, so this cap bounds the read without making
 * either number wrong. It has to stay generous enough that a takedown and the
 * reversal undoing it normally land in the same window.
 */
const EVENT_WINDOW = 50

export type PublicEventRow = Pick<
  ModerationEventRow,
  | 'id'
  | 'action'
  | 'subjectType'
  | 'subjectUri'
  | 'createdAt'
  | 'expiresAt'
  | 'durationInHours'
  | 'createLabelVals'
  | 'negateLabelVals'
  | 'meta'
>

export const publicEventSelection = [
  'id',
  'action',
  'subjectType',
  'subjectUri',
  'createdAt',
  'expiresAt',
  'durationInHours',
  'createLabelVals',
  'negateLabelVals',
  sql<
    PublicEventRow['meta']
  >`jsonb_build_object('targetServices', meta->'targetServices', 'policies', meta->'policies')`.as(
    'meta',
  ),
] as const

export const publicStatusSelection = [
  'id',
  'did',
  'recordPath',
  'convoId',
  'recordCid',
  'blobCids',
  'takendown',
  'suspendUntil',
  'appealed',
  'lastAppealedAt',
  'createdAt',
  'updatedAt',
] as const
export type PublicStatusRow = Pick<
  ModerationSubjectStatusRow,
  (typeof publicStatusSelection)[number]
>

/** Everything one `subjectView` needs, as loaded from the database. */
export type SubjectSnapshot = {
  status: PublicStatusRow | null
  events: PublicEventRow[]
  /** Active, non-negated, unexpired label values on the subject. */
  labels: string[]
  /** Total public actions, exact even when `events` was capped. */
  actionCount: number
  firstActionAt: DatetimeString | null
  lastActionAt?: DatetimeString | null
  /** Newest action the user is allowed to appeal, if any. */
  latestAppealableAt: DatetimeString | null
  appealReport: AppealReport | null
  eligibility?: AppealEligibility
}

type EventTotals = {
  actionCount: number
  firstActionAt: DatetimeString | null
  latestAppealableAt: DatetimeString | null
}

/** Load current enforcement independently of the visible event history. */
export async function loadSubjectEnforcement(
  db: Database,
  subject: ModSubject,
) {
  const statusId = getStatusIdentifierFromEvent(subject.info())
  const [status, labelRows] = await Promise.all([
    db.db
      .selectFrom('moderation_subject_status')
      .where('did', '=', statusId.did)
      .where('recordPath', '=', statusId.recordPath)
      .where('convoId', '=', statusId.convoId)
      .select(publicStatusSelection)
      .executeTakeFirst(),
    db.db
      .selectFrom('label')
      .where('uri', '=', subjectLabelUri(subject))
      .where('neg', '=', false)
      .where((eb) =>
        eb.or([eb('exp', 'is', null), eb('exp', '>', currentDatetimeString())]),
      )
      .select('val')
      .execute(),
  ])
  return { status: status ?? null, labels: labelRows.map((row) => row.val) }
}

/**
 * Load the public moderation state needed to hydrate one subject view.
 *
 * Only public columns are read. Event comments, `report.actionNote`, and
 * `report_activity.internalNote` are moderator-facing and never leave the
 * database on this path.
 */
export const loadSubject = async (
  db: Database,
  subject: ModSubject,
  startAt?: DatetimeString,
): Promise<SubjectSnapshot> => {
  if (!inboxHasStarted(startAt))
    return {
      status: null,
      events: [],
      labels: [],
      actionCount: 0,
      firstActionAt: null,
      latestAppealableAt: null,
      appealReport: null,
    }
  const [enforcement, events, totals, appealHistory] = await Promise.all([
    loadSubjectEnforcement(db, subject),
    db.db
      .selectFrom('moderation_event')
      .where((eb) => eventSubjectFilter(eb, subject))
      .where('action', 'in', [...PUBLIC_EVENT_ACTIONS])
      .$if(startAt !== undefined, (qb) => qb.where('createdAt', '>=', startAt!))
      .orderBy('id', 'desc')
      .limit(EVENT_WINDOW)
      .select(publicEventSelection)
      .execute(),

    db.db
      .selectFrom('moderation_event')
      .where((eb) => eventSubjectFilter(eb, subject))
      .where('action', 'in', [...PUBLIC_EVENT_ACTIONS])
      .$if(startAt !== undefined, (qb) => qb.where('createdAt', '>=', startAt!))
      .select([
        sql<number>`count(*) FILTER (WHERE action <> ${REVERSE_TAKEDOWN})::int`.as(
          'actionCount',
        ),
        sql<
          string | null
        >`min("createdAt") FILTER (WHERE action <> ${REVERSE_TAKEDOWN})`.as(
          'firstActionAt',
        ),
        sql<
          string | null
        >`max("createdAt") FILTER (WHERE action IN (${sql.join(APPEALABLE_EVENT_ACTIONS)}))`.as(
          'latestAppealableAt',
        ),
      ])
      .executeTakeFirstOrThrow() as Promise<EventTotals>,

    findAppealHistory(db, subject, startAt),
  ])

  let latestAppealableAt = totals.latestAppealableAt
  if (
    (startAt && !latestAppealableAt) ||
    !hasKnownLatestAppealable(latestAppealableAt, events)
  ) {
    latestAppealableAt = await findLatestAppealableAt(db, subject)
  }

  return {
    status: enforcement.status,
    events,
    labels: enforcement.labels,
    actionCount: totals.actionCount,
    firstActionAt: totals.firstActionAt,
    latestAppealableAt,
    appealReport: appealHistory.report,
    eligibility: appealHistory.eligibility,
  }
}

export type SubjectViewInput = {
  subject: ModSubject
  /** DID of the moderation service the view speaks for. */
  serviceDid: string
  cfg: InboxConfig
  snapshot: SubjectSnapshot
  policyList?: PolicyList
  seenAt?: DatetimeString | null
  /**
   * Hide a subject whose public actions all predate `cfg.startAt`. Defaults to
   * true; the appeal response disables it because such a subject stays
   * appealable.
   */
  requireVisibleActions?: boolean
  /** Do not date a tag-only appeal response by its private status row. */
  hideStatusCreatedAt?: boolean
}

export type EnforcementViewInput = {
  subject: ModSubject
  status: Pick<ModerationSubjectStatusRow, 'takendown' | 'suspendUntil'> | null
  /** Active, non-negated, unexpired label values on the subject. */
  labels: string[]
  /** Public action history, newest first, used only for the takedown's scope. */
  actions: ActionView[]
}

const splitVals = (vals: string | null): string[] =>
  vals?.length ? vals.split(' ').filter(Boolean) : []

/** `!takedown` and `!suspend` are already carried by the enforcement state. */
const withoutTakedownLabels = (vals: string[]): string[] =>
  vals.filter((val) => val !== TAKEDOWN_LABEL && val !== SUSPEND_LABEL)

const splitMeta = (row: PublicEventRow, key: string): string[] => {
  const raw = row.meta?.[key]
  return typeof raw === 'string' && raw.length ? raw.split(',') : []
}

/**
 * `targetServices` names where a takedown was applied; empty means everywhere.
 * An appview-only takedown is visible in the app but leaves the record hosted,
 * which is what `app` means here.
 */
const takedownScope = (row: PublicEventRow): ActionView['scope'] => {
  const services = splitMeta(row, 'targetServices')
  if (!services.length) return 'network'
  return services.includes('pds') ? 'network' : 'app'
}

export const toActionView = (
  row: PublicEventRow,
  policyList: PolicyList = {},
  defaultPolicyUrl = DEFAULT_INBOX_POLICY_URL,
): ActionView | null => {
  const type = publicActionType(row)
  if (!type) return null

  const view: ActionView = {
    id: row.id,
    type,
    createdAt: row.createdAt,
  }
  if (row.expiresAt) view.expiresAt = row.expiresAt

  if (row.action === TAKEDOWN) {
    if (type !== 'actionTaken') view.scope = takedownScope(row)
    const keys = splitMeta(row, 'policies')
    if (keys.length) {
      view.policies = toActionPolicies(keys, policyList, defaultPolicyUrl)
    }
  }
  if (row.action === LABEL) {
    view.scope = 'app'
    const labels = withoutTakedownLabels(
      type === 'labelApplied'
        ? splitVals(row.createLabelVals)
        : splitVals(row.negateLabelVals),
    )
    if (labels.length) view.labels = labels
  }
  return view
}

/**
 * Map raw moderation events to the public action history, newest first.
 *
 * Reversals do not appear as actions. A `modEventReverseTakedown` stamps
 * `reversedAt` on the newest takedown it undoes, and a label negation does the
 * same to the `labelApplied` that put those values there - so the user sees
 * "removed, then restored" as one action with an end date rather than as two
 * unrelated events.
 */
export const toActionViews = (
  rows: PublicEventRow[],
  policyList: PolicyList = {},
  defaultPolicyUrl = DEFAULT_INBOX_POLICY_URL,
): ActionView[] => {
  // Oldest first, so a reversal always meets the action it undoes.
  const ordered = [...rows].sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id - b.id,
  )

  const actions: ActionView[] = []
  const openTakedowns: ActionView[] = []
  const openLabels = new Map<string, ActionView>()

  for (const row of ordered) {
    if (row.action === REVERSE_TAKEDOWN) {
      const takedown = openTakedowns.pop()
      if (takedown) takedown.reversedAt = row.createdAt
      continue
    }

    const view = toActionView(row, policyList, defaultPolicyUrl)
    if (!view) continue
    actions.push(view)

    if (row.action === TAKEDOWN) {
      openTakedowns.push(view)
    }
    if (row.action === LABEL) {
      for (const val of withoutTakedownLabels(splitVals(row.negateLabelVals))) {
        const applied = openLabels.get(val)
        if (applied) {
          applied.reversedAt = row.createdAt
          openLabels.delete(val)
        }
      }
      for (const val of withoutTakedownLabels(splitVals(row.createLabelVals))) {
        openLabels.set(val, view)
      }
    }
  }

  return actions.reverse()
}

const TAKEDOWN_TYPES = new Set([
  'contentRemoved',
  'accountSuspended',
  'accountTakedown',
])

/**
 * Current enforcement, as a single state.
 *
 * A subject can be labeled and taken down at once, so precedence decides which
 * one `state` reports: takendown > suspended > removed > labeled > none. Which
 * of `takendown` / `suspended` / `removed` applies is a question of subject
 * type and duration, not of three separate flags - a record is `removed`, an
 * account is `takendown`, and either becomes a suspension when the takedown
 * carried a duration.
 *
 * `labels[]` carries the label values whichever state won, minus `!takedown`
 * and `!suspend`: those are written straight to the label table by the
 * takedown paths and already say what `state` says.
 */
export const toEnforcementView = ({
  subject,
  status,
  labels,
  actions,
}: EnforcementViewInput): EnforcementView => {
  const active = labels.filter(
    (val) => val !== TAKEDOWN_LABEL && val !== SUSPEND_LABEL,
  )
  const suspendUntil = status?.suspendUntil
  // @NOTE A timed takedown stays temporary until the reversal is processed.
  const temporary =
    !!suspendUntil &&
    (!!status?.takendown || new Date(suspendUntil) > new Date())
  // @NOTE Ozone records message takedowns without removing the message.
  const enforced = !subject.isMessage() && (!!status?.takendown || temporary)

  let state: EnforcementView['state'] = 'none'
  if (enforced) {
    if (!subject.isRepo()) state = 'removed'
    else state = temporary ? 'suspended' : 'takendown'
  } else if (active.length) {
    state = 'labeled'
  }

  const view: EnforcementView = { state }
  if (state === 'none') return view

  if (state === 'labeled') {
    view.scope = 'app'
  } else {
    const takedown = actions.find(
      (action) => TAKEDOWN_TYPES.has(action.type) && !action.reversedAt,
    )
    if (takedown?.scope) view.scope = takedown.scope
    if (temporary && suspendUntil) view.expiresAt = suspendUntil
  }

  if (active.length) view.labels = active
  return view
}

const latest = (
  ...times: (DatetimeString | null | undefined)[]
): DatetimeString | null => {
  const known = times.filter((time): time is DatetimeString => !!time)
  if (!known.length) return null
  return known.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b))
}

/**
 * Compose one `tools.ozone.inbox.defs#subjectView` from an already-loaded
 * snapshot. Pure and synchronous: every query belongs to the caller, so the
 * view rules can be read and tested without a database.
 *
 * Returns null when the subject has no moderation history at all - it has
 * never been actioned and has no status row - which is not a subject the
 * inbox has anything to say about.
 *
 * `isRead` compares the public update timestamp with the subject-section
 * watermark. A missing watermark means unread.
 */
export const toSubjectView = ({
  subject,
  serviceDid,
  snapshot,
  cfg,
  policyList = {},
  seenAt = null,
  requireVisibleActions = true,
  hideStatusCreatedAt = false,
}: SubjectViewInput): SubjectView | null => {
  if (!inboxHasStarted(cfg.startAt)) return null
  if (requireVisibleActions && cfg.startAt && !snapshot.actionCount) return null
  if (!snapshot.status && !snapshot.actionCount) return null

  const actions = toActionViews(
    snapshot.events,
    policyList,
    cfg.policyDefaultUrl ?? DEFAULT_INBOX_POLICY_URL,
  )
  const enforcement = toEnforcementView({
    subject,
    status: snapshot.status,
    labels: snapshot.labels,
    actions,
  })
  const publicAppeal =
    snapshot.appealReport &&
    (!cfg.startAt || snapshot.appealReport.createdAt >= cfg.startAt)
      ? snapshot.appealReport
      : null
  const { view: appeal, availableActions } = toAppealState({
    subject,
    status:
      snapshot.status &&
      cfg.startAt &&
      snapshot.status.lastAppealedAt &&
      snapshot.status.lastAppealedAt < cfg.startAt
        ? { ...snapshot.status, lastAppealedAt: null }
        : snapshot.status,
    report: publicAppeal,
    eligibilityReport: snapshot.appealReport,
    eligibility: snapshot.eligibility,
    latestAppealableAt: snapshot.latestAppealableAt,
    windowMonths: cfg.appealWindowMonths,
  })
  if (
    cfg.startAt &&
    snapshot.latestAppealableAt &&
    snapshot.latestAppealableAt < cfg.startAt
  ) {
    delete appeal.appealableUntil
  }

  // The subject dates from its first action, not from whenever Ozone first
  // opened a status row for it. A status row older than the inbox start would
  // date the subject by hidden history, so the visible appeal dates it instead.
  const statusCreatedAt =
    (hideStatusCreatedAt && !snapshot.actionCount) ||
    (cfg.startAt && snapshot.status && snapshot.status.createdAt < cfg.startAt)
      ? null
      : snapshot.status?.createdAt
  const createdAt =
    snapshot.firstActionAt ??
    statusCreatedAt ??
    publicAppeal?.createdAt ??
    currentDatetimeString()
  const updatedAt =
    latest(
      actions[0]?.createdAt,
      snapshot.lastActionAt,
      publicAppeal?.updatedAt,
      appeal.appealedAt,
      appeal.resolvedAt,
      snapshot.status?.updatedAt,
    ) ?? createdAt

  const view: SubjectView = {
    src: serviceDid as DidString,
    subject: subject.lex() as SubjectView['subject'],
    enforcement,
    appeal,
    availableActions,
    isRead: isRead(updatedAt, seenAt),
    createdAt,
    updatedAt,
  }
  if (actions.length) {
    view.latestAction = actions[0]
    view.actionCount = snapshot.actionCount
  }
  return view
}

/**
 * Load a subject and compose its view: the read path in one call, for callers
 * that have a database and a subject and want the finished thing.
 */
export const hydrateSubjectView = async (
  db: Database,
  subject: ModSubject,
  serviceDid: DidString,
  cfg: InboxConfig,
  seenAt?: DatetimeString | null,
  options: Pick<
    SubjectViewInput,
    'requireVisibleActions' | 'hideStatusCreatedAt'
  > = {},
): Promise<SubjectView | null> => {
  const [snapshot, policyList] = await Promise.all([
    loadSubject(db, subject, cfg.startAt),
    loadPolicyList(db, serviceDid),
  ])
  return toSubjectView({
    subject,
    serviceDid,
    cfg,
    seenAt,
    snapshot,
    policyList,
    ...options,
  })
}
