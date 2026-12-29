import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { getProfiles } from '../../../../handlers/getProfiles.js'
import { internal } from '../../../../lexicons/index.js'
import { resHeaders } from '../../../util.js'

export default function (server: Server, ctx: AppContext) {
  server.add(internal.bsky.actor.getProfiles, {
    auth: ctx.authVerifier.internal,
    handler: async ({ auth, input, req }) => {
      const { viewer } = ctx.authVerifier.parseCreds(auth)
      const { moderationOptions } = input.body
      const labelers = ctx.reqLabelers(req)
      const hydrateCtx = await ctx.hydrator.createContext({
        xrpcEndpoint: internal.bsky.actor.getProfiles.$lxm,
        viewer,
        labelers,
        includeTakedowns: moderationOptions?.includeTakedowns,
        include3pBlocks: moderationOptions?.include3pBlocks,
      })

      const result = await getProfiles({ ...input.body, hydrateCtx }, ctx)

      return {
        encoding: 'application/json',
        body: result,
        headers: resHeaders({ labelers: hydrateCtx.labelers }),
      }
    },
  })
}
