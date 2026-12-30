import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { getQuotes } from '../../../../handlers/getQuotes.js'
import { internal } from '../../../../lexicons/index.js'
import { fillPage, resHeaders } from '../../../util.js'

export default function (server: Server, ctx: AppContext) {
  server.add(internal.bsky.feed.getQuotes, {
    auth: ctx.authVerifier.internal,
    handler: async ({ input, auth, req }) => {
      const { viewer } = ctx.authVerifier.parseCreds(auth)
      const { moderationOptions } = input.body
      const labelers = ctx.reqLabelers(req)
      const hydrateCtx = await ctx.hydrator.createContext({
        xrpcEndpoint: internal.bsky.feed.getQuotes.$lxm,
        labelers,
        viewer,
        includeTakedowns: moderationOptions?.includeTakedowns,
        include3pBlocks: moderationOptions?.include3pBlocks,
      })

      const result = await fillPage({
        cursor: input.body.cursor,
        limit: input.body.limit,
        fetch: ({ cursor, limit }) =>
          getQuotes({ ...input.body, cursor, limit, hydrateCtx }, ctx),
        items: (r) => r.posts,
      })
      return {
        encoding: 'application/json',
        body: result,
        headers: resHeaders({ labelers: hydrateCtx.labelers }),
      }
    },
  })
}
