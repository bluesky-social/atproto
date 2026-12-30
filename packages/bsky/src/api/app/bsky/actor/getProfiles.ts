import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { getProfiles } from '../../../../handlers/getProfiles.js'
import { app } from '../../../../lexicons/index.js'
import { resHeaders } from '../../../util.js'

export default function (server: Server, ctx: AppContext) {
  server.add(app.bsky.actor.getProfiles, {
    auth: ctx.authVerifier.standardReadOrModServiceOptional(),
    opts: {
      // @TODO remove after grace period has passed, behavior is non-standard.
      // temporarily added for compat w/ previous version of xrpc-server to avoid breakage of a few specified parties.
      paramsParseLoose: true,
    },
    handler: async ({ auth, params, req }) => {
      const { viewer, includeTakedowns, skipViewerBlocks } =
        ctx.authVerifier.parseCreds(auth)
      const labelers = ctx.reqLabelers(req)
      const hydrateCtx = await ctx.hydrator.createContext({
        xrpcEndpoint: app.bsky.actor.getProfiles.$lxm,
        viewer,
        labelers,
        includeTakedowns,
        skipViewerBlocks,
      })

      const dids = await ctx.hydrator.actor.getDidsDefined(params.actors)
      const result = await getProfiles(
        { dids, socialProof: dids, hydrateCtx },
        ctx,
      )

      const repoRev = await ctx.hydrator.actor.getRepoRevSafe(viewer)

      return {
        encoding: 'application/json',
        body: result,
        headers: resHeaders({
          repoRev,
          labelers: hydrateCtx.labelers,
        }),
      }
    },
  })
}
