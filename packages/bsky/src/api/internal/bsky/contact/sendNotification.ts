import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { sendNotification } from '../../../../handlers/sendNotification.js'
import { internal } from '../../../../lexicons/index.js'

export default function (server: Server, ctx: AppContext) {
  server.add(internal.bsky.contact.sendNotification, {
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
