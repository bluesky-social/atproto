import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { getAuthorFeed } from '../../../../handlers/getAuthorFeed.js'
import { internal } from '../../../../lexicons/index.js'
import { fillPage, resHeaders } from '../../../util.js'

export default function (server: Server, ctx: AppContext) {
  server.add(internal.bsky.feed.getAuthorFeed, {
    auth: ctx.authVerifier.internal,
    handler: async ({ input, auth, req }) => {
      const { viewer } = ctx.authVerifier.parseCreds(auth)
      const { moderationOptions } = input.body
      const labelers = ctx.reqLabelers(req)
      const hydrateCtx = await ctx.hydrator.createContext({
        xrpcEndpoint: internal.bsky.feed.getAuthorFeed.$lxm,
        labelers,
        viewer,
        includeTakedowns: moderationOptions?.includeTakedowns,
        include3pBlocks: moderationOptions?.include3pBlocks,
        features: ctx.featureGatesClient.scope(
          ctx.featureGatesClient.parseUserContextFromHandler({ viewer, req }),
        ),
      })

      const result = await fillPage({
        cursor: input.body.cursor,
        limit: input.body.limit,
        fetch: ({ cursor, limit }) =>
          getAuthorFeed({ ...input.body, cursor, limit, hydrateCtx }, ctx),
        items: (r) => r.feed,
      })

      return {
        encoding: 'application/json',
        body: result,
        headers: resHeaders({ labelers: hydrateCtx.labelers }),
      }
    },
  })
}
