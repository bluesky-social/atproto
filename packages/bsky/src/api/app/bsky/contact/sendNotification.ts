import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { sendNotification } from '../../../../handlers/send-notification.js'
import { app } from '../../../../lexicons/index.js'

/** @deprecated Use internal.bsky.contact.sendNotification instead. */
export default function (server: Server, ctx: AppContext) {
  server.add(app.bsky.contact.sendNotification, {
    auth: ctx.authVerifier.internal,
    handler: async ({ input }) => {
      await sendNotification(ctx, input.body)

      return {
        encoding: 'application/json',
        body: {},
      }
    },
  })
}
