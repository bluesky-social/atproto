import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { resolveHandle } from '../../../../handlers/resolveHandle.js'
import { internal } from '../../../../lexicons/index.js'

export default function (server: Server, ctx: AppContext) {
  server.add(internal.bsky.identity.resolveHandle, {
    auth: ctx.authVerifier.internal,
    handler: async ({ input }) => {
      const result = await resolveHandle(input.body, ctx)
      return {
        encoding: 'application/json',
        body: result,
      }
    },
  })
}
