import { type Selectable, sql } from 'kysely'
import pg from 'pg'
import { MINUTE, SECOND } from '@atproto/common'
import type { DidString } from '@atproto/lex-schema'
import {
  assertProtectedTagAction,
  getProtectedTags,
} from '../api/moderation/util.js'
import type { Database } from '../db/index.js'
import type { ScheduledAction } from '../db/schema/scheduled-action.js'
import { tools } from '../lexicons/index.js'
import { dbLogger } from '../logger.js'
import type {
  ModerationService,
  ModerationServiceCreator,
} from '../mod-service/index.js'
import { RepoSubject } from '../mod-service/subject.js'
import type { ModEventType } from '../mod-service/types.js'
import type { ScheduledActionServiceCreator } from '../scheduled-action/service.js'
import type { ScheduledTakedownEventData } from '../scheduled-action/types.js'
import type {
  SettingService,
  SettingServiceCreator,
} from '../setting/service.js'
import { retryHttp } from '../util.js'

const RETRYABLE_SQL_STATES = new Set([
  '40001', // serialization_failure
  '40P01', // deadlock_detected
  '55P03', // lock_not_available
])

export class ScheduledActionProcessor {
  destroyed = false
  processingPromise: Promise<void> = Promise.resolve()
  timer?: NodeJS.Timeout

  constructor(
    private db: Database,
    private serviceDid: DidString,
    private settingService: SettingServiceCreator,
    private modService: ModerationServiceCreator,
    private scheduledActionService: ScheduledActionServiceCreator,
  ) {}

  start() {
    this.poll()
  }

  poll() {
    if (this.destroyed) return
    this.processingPromise = this.findAndExecuteScheduledActions()
      .catch((err) =>
        dbLogger.error({ err }, 'scheduled action processing errored'),
      )
      .finally(() => {
        this.timer = setTimeout(() => this.poll(), getInterval())
      })
  }

  async destroy() {
    this.destroyed = true
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
    await this.processingPromise
  }

  async executeScheduledAction(actionId: number) {
    const executed = await this.db
      .transaction(async (dbTxn) => {
        await boundScheduledActionLockWait(dbTxn)
        const settingService = this.settingService(dbTxn)
        const moderationTxn = this.modService(dbTxn)
        const scheduledActionTxn = this.scheduledActionService(dbTxn)

        const action = await dbTxn.db
          .selectFrom('scheduled_action')
          .selectAll()
          .where('id', '=', actionId)
          .where('status', '=', 'pending')
          .forUpdate()
          .skipLocked()
          .executeTakeFirst()

        if (!action) {
          // Already processed, cancelled, or locked by another transaction.
          return
        }

        let event: ModEventType
        let email: { subject: string; content: string } | undefined
        let modTool: tools.ozone.moderation.defs.ModTool | undefined

        // Create the appropriate moderation action based on the scheduled action type
        switch (action.action) {
          case 'takedown':
            {
              const eventData = action.eventData as ScheduledTakedownEventData
              modTool = eventData.modTool
              event = tools.ozone.moderation.defs.modEventTakedown.$build({
                comment: `[SCHEDULED_ACTION] ${eventData.comment || 'Scheduled takedown executed'}`,
                durationInHours: eventData.durationInHours,
                acknowledgeAccountSubjects:
                  eventData.acknowledgeAccountSubjects,
                policies: eventData.policies,
                severityLevel: eventData.severityLevel,
                strikeCount: eventData.strikeCount,
                strikeExpiresAt: eventData.strikeExpiresAt,
              })

              if (eventData.emailSubject && eventData.emailContent) {
                email = {
                  subject: eventData.emailSubject,
                  content: eventData.emailContent,
                }
              }
            }
            break
          default:
            throw new Error(
              `Unsupported scheduled action type: ${action.action}`,
            )
        }

        const moderationEvent = await this.performTakedown({
          action,
          event,
          modTool,
          moderationTxn,
          settingService,
        })

        // Mark the scheduled action as executed
        await scheduledActionTxn.markActionAsExecuted(
          actionId,
          moderationEvent.event.id,
        )

        await scheduledActionTxn.linkExecutedReports(
          action,
          moderationEvent.event.id,
          moderationEvent.event.createdAt,
          moderationTxn.cfg.inbox.startAt,
          moderationTxn.cfg.inbox.pushEnabled ?? false,
        )

        return { action, email, modTool, eventId: moderationEvent.event.id }
      })
      .catch(async (error: unknown) => {
        if (
          error instanceof pg.DatabaseError &&
          error.code &&
          RETRYABLE_SQL_STATES.has(error.code)
        ) {
          dbLogger.warn(
            { scheduledActionId: actionId, err: error },
            'scheduled action will retry on the next poll',
          )
          return
        }

        const errorMessage =
          error instanceof Error ? error.message : 'Unknown error'

        // Record failure after rolling back the takedown and report changes.
        const recordedFailure = await this.db.transaction(async (dbTxn) => {
          await boundScheduledActionLockWait(dbTxn)
          const action = await dbTxn.db
            .selectFrom('scheduled_action')
            .selectAll()
            .where('id', '=', actionId)
            .where('status', '=', 'pending')
            .forUpdate()
            .skipLocked()
            .executeTakeFirst()
          if (!action) return false

          const scheduledActionTxn = this.scheduledActionService(dbTxn)
          await scheduledActionTxn.markActionAsFailed(actionId, errorMessage)
          await scheduledActionTxn.reopenScheduledReports(action, {
            type: 'failed',
            reason: errorMessage,
          })
          return true
        })

        if (!recordedFailure) return
        dbLogger.error(
          { scheduledActionId: actionId, error: errorMessage },
          'failed to execute scheduled action',
        )
      })

    if (!executed) return
    const { action, email, modTool, eventId } = executed
    dbLogger.info(
      {
        did: action.did,
        scheduledActionId: actionId,
        moderationEventId: eventId,
      },
      'executed scheduled action',
    )
    if (email) {
      await this.sendTakedownEmail(action, email, modTool)
    }
  }

  async performTakedown({
    action,
    event,
    modTool,
    moderationTxn,
    settingService,
  }: {
    action: Selectable<ScheduledAction>
    event: ModEventType
    modTool: tools.ozone.moderation.defs.ModTool | undefined

    moderationTxn: ModerationService
    settingService: SettingService
  }) {
    const subject = new RepoSubject(action.did)

    const status = await moderationTxn.getStatus(subject)

    if (status?.takendown) {
      throw new Error(`Account is already taken down`)
    }

    if (status?.tags?.length) {
      const protectedTags = await getProtectedTags(
        settingService,
        this.serviceDid,
      )

      if (protectedTags) {
        assertProtectedTagAction({
          protectedTags,
          subjectTags: status.tags,
          actionAuthor: action.createdBy,
          isAdmin: true,
          isModerator: false,
          isTriage: false,
        })
      }
    }

    // log the event which also applies the necessary state changes to moderation subject
    const moderationEvent = await moderationTxn.logEvent({
      event,
      subject,
      modTool,
      createdBy: action.createdBy,
    })

    // register the takedown in event pusher
    await moderationTxn.takedownRepo(
      subject,
      moderationEvent.event.id,
      new Set(
        moderationEvent.event.meta?.targetServices
          ? `${moderationEvent.event.meta.targetServices}`.split(',')
          : undefined,
      ),
    )

    await moderationTxn.acknowledgeAccountSubjects(moderationEvent.event, {
      inboxPushEnabled: moderationTxn.cfg.inbox.pushEnabled,
      isAutomated: true,
    })

    return moderationEvent
  }

  private async sendTakedownEmail(
    action: Selectable<ScheduledAction>,
    email: { subject: string; content: string },
    modTool: tools.ozone.moderation.defs.ModTool | undefined,
  ) {
    const moderation = this.modService(this.db)
    let isDelivered = false
    try {
      await retryHttp(() =>
        moderation.sendEmail({ ...email, recipientDid: action.did }),
      )
      isDelivered = true
    } catch (err) {
      dbLogger.error({ err, did: action.did }, 'failed to send takedown email')
    }

    await this.db
      .transaction((dbTxn) =>
        this.modService(dbTxn).logEvent({
          event: tools.ozone.moderation.defs.modEventEmail.$build({
            content: email.content,
            subjectLine: email.subject,
            comment: [
              'Communication attached to scheduled action',
              isDelivered ? '' : 'Email delivery failed',
            ].join('.'),
            isDelivered,
          }),
          subject: new RepoSubject(action.did),
          modTool,
          createdBy: action.createdBy,
        }),
      )
      .catch((err) => {
        dbLogger.error(
          { err, did: action.did, scheduledActionId: action.id },
          'failed to log takedown email',
        )
      })
  }

  async findAndExecuteScheduledActions() {
    const scheduledActionService = this.scheduledActionService(this.db)
    const now = new Date()

    const actionsToExecute =
      await scheduledActionService.getPendingActionsToExecute(now)

    for (const action of actionsToExecute) {
      // For randomized execution, check if we should execute now or wait
      if (action.randomizeExecution && action.executeAfter) {
        const executeAfter = new Date(action.executeAfter)
        // Default to a 30 second window for execution
        const executeUntil = action.executeUntil
          ? new Date(action.executeUntil)
          : new Date(executeAfter.getTime() + 30 * SECOND)

        // Only execute if we're past the earliest time
        if (now < executeAfter) {
          continue
        }

        // For randomized scheduling, randomly decide whether to execute now
        // The probability increases as we get closer to the deadline
        const timeRange = executeUntil.getTime() - executeAfter.getTime()
        const timeElapsed = now.getTime() - executeAfter.getTime()
        const executeProb = Math.min(timeElapsed / timeRange, 1)

        // Execute with increasing probability as we approach the deadline
        // Always execute if we're at or past the deadline
        if (now < executeUntil && Math.random() > executeProb * 0.1) {
          continue
        }
      }

      await this.executeScheduledAction(action.id).catch((err) => {
        dbLogger.error(
          { err, scheduledActionId: action.id },
          'scheduled action processing failed',
        )
      })
    }
  }
}

async function boundScheduledActionLockWait(db: Database) {
  // Keep a blocked action from holding up the poll. Preserve shorter timeouts.
  await sql`
    select set_config('lock_timeout', '2s', true)
    from pg_settings
    where name = 'lock_timeout' and (setting::int = 0 or setting::int > 2000)
  `.execute(db.db)
}

const getInterval = (): number => {
  // Process scheduled actions every minute
  const now = Date.now()
  const intervalMs = MINUTE
  const nextIteration = Math.ceil(now / intervalMs)
  return nextIteration * intervalMs - now
}
