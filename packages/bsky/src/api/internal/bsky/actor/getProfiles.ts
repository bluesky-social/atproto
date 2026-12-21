import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { getProfiles } from '../../../../handlers/get-profiles.js'
import { internal } from '../../../../lexicons/index.js'

export default function (server: Server, ctx: AppContext) {
  server.add(internal.bsky.actor.getProfiles, {
    auth: ctx.authVerifier.internal,
    handler: async ({ params, auth, req }) => {
      const creds = ctx.authVerifier.parseCreds(auth)
      const labelers = ctx.reqLabelers(req)
      const hydrateCtx = await ctx.hydrator.createContext({
        xrpcEndpoint: internal.bsky.actor.getProfiles.$lxm,
        viewer: creds.viewer,
        labelers,
        includeTakedowns: params.includeTakedowns && creds.includeTakedowns,
      })

      const result = await getProfiles({ ...params, hydrateCtx }, ctx)

      return {
        encoding: 'application/json',
        body: result,
      }
    },
  })
}
