import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { getPosts } from '../../../../handlers/get-posts.js'
import { internal } from '../../../../lexicons/index.js'
import { resHeaders } from '../../../util.js'

export default function (server: Server, ctx: AppContext) {
  server.add(internal.bsky.feed.getPosts, {
    auth: ctx.authVerifier.internal,
    handler: async ({ params, auth, req }) => {
      const creds = ctx.authVerifier.parseCreds(auth)
      const labelers = ctx.reqLabelers(req)
      const hydrateCtx = await ctx.hydrator.createContext({
        xrpcEndpoint: internal.bsky.feed.getPosts.$lxm,
        labelers,
        viewer: creds.viewer,
        includeTakedowns: params.includeTakedowns && creds.includeTakedowns,
        include3pBlocks: params.include3pBlocks && creds.include3pBlocks,
      })

      const results = await getPosts({ ...params, hydrateCtx }, ctx)

      return {
        encoding: 'application/json',
        body: results,
        headers: resHeaders({ labelers: hydrateCtx.labelers }),
      }
    },
  })
}
