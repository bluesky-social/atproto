import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { getRelationships } from '../../../../handlers/getRelationships.js'
import { app } from '../../../../lexicons/index.js'

export default function (server: Server, ctx: AppContext) {
  server.add(app.bsky.graph.getRelationships, {
    auth: ctx.authVerifier.standardReadOptional(),
    handler: async ({ params }) => {
      const result = await getRelationships(params, ctx)
      return {
        encoding: 'application/json',
        body: result,
      }
    },
  })
}
