import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { getPosts } from '../../../../handlers/getPosts.js'
import { internal } from '../../../../lexicons/index.js'
import { resHeaders } from '../../../util.js'

export default function (server: Server, ctx: AppContext) {
  server.add(internal.bsky.feed.getPosts, {
    auth: ctx.authVerifier.internal,
    handler: async ({ input, auth, req }) => {
      const { viewer } = ctx.authVerifier.parseCreds(auth)
      const { moderationOptions } = input.body
      const labelers = ctx.reqLabelers(req)
      const hydrateCtx = await ctx.hydrator.createContext({
        xrpcEndpoint: internal.bsky.feed.getPosts.$lxm,
        labelers,
        viewer,
        includeTakedowns: moderationOptions?.includeTakedowns,
        include3pBlocks: moderationOptions?.include3pBlocks,
      })

      const results = await getPosts({ ...input.body, hydrateCtx }, ctx)

      return {
        encoding: 'application/json',
        body: results,
        headers: resHeaders({ labelers: hydrateCtx.labelers }),
      }
    },
  })
}
