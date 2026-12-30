import { InvalidRequestError, type Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../context.js'
import { tools } from '../../lexicons/index.js'
import { QueueAccess } from '../../queue/access.js'
import { createReportActivity } from '../../report/activity.js'
import { getAuthDid } from '../util.js'

export default function (server: Server, ctx: AppContext) {
  server.add(tools.ozone.report.closeReport, {
    auth: ctx.authVerifier.modOrAdminToken,
    handler: async ({ input, auth }) => {
      const {
        reportId,
        actionEventId,
        overrideActiveReview,
        internalNote,
        isAutomated,
        meta,
      } = input.body
      const queueAccess = await QueueAccess.forActor(ctx.db, auth.credentials)
      try {
        await createReportActivity(ctx.db, {
          reportId,
          activityType: 'closeActivity',
          internalNote,
          isAutomated,
          meta,
          createdBy:
            getAuthDid(auth, ctx.cfg.service.did) ?? ctx.cfg.service.did,
          inboxStartAt: ctx.cfg.inbox.startAt,
          inboxPushEnabled: ctx.cfg.inbox.pushEnabled,
          closure: { actionEventId, overrideActiveReview, queueAccess },
        })
      } catch (err) {
        if (
          err instanceof InvalidRequestError &&
          (err.error === 'AlreadyInTargetState' ||
            err.error === 'ReportUnderReview')
        ) {
          return { encoding: 'application/json', body: { closed: false } }
        }
        throw err
      }
      return { encoding: 'application/json', body: { closed: true } }
    },
  })
}
