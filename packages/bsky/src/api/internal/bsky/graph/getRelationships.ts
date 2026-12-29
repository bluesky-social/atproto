import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { getRelationships } from '../../../../handlers/getRelationships.js'
import { internal } from '../../../../lexicons/index.js'

export default function (server: Server, ctx: AppContext) {
  server.add(internal.bsky.graph.getRelationships, {
    auth: ctx.authVerifier.internal,
    handler: async ({ input }) => {
      const result = await getRelationships(input.body, ctx)
      return {
        encoding: 'application/json',
        body: result,
      }
    },
  })
}
