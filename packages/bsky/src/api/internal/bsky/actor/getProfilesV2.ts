import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { getProfiles } from '../../../../handlers/get-profiles.js'
import { internal } from '../../../../lexicons/index.js'

export default function (server: Server, ctx: AppContext) {
  server.add(internal.bsky.actor.getProfilesV2, {
    auth: ctx.authVerifier.internal,
    handler: async ({ input, auth, req }) => {
      const { viewer } = ctx.authVerifier.parseCreds(auth)
      const { moderationOptions } = input.body
      const hydrateCtx = await ctx.hydrator.createContext({
        xrpcEndpoint: internal.bsky.actor.getProfilesV2.$lxm,
        viewer,
        labelers: ctx.reqLabelers(req),
        includeTakedowns: moderationOptions?.includeTakedowns,
        include3pBlocks: moderationOptions?.include3pBlocks,
      })

      const result = await getProfiles({ ...input.body, hydrateCtx }, ctx)
      return { encoding: 'application/json', body: result }
    },
  })
}
