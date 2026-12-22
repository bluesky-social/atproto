import { noUndefinedVals } from '@atproto/common'
import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { getTrends } from '../../../../handlers/getTrends.js'
import { internal } from '../../../../lexicons/index.js'
import { getAtprotoPassthroughHeaders } from '../../../../util/headers.js'

export default function (server: Server, ctx: AppContext) {
  server.add(internal.bsky.unspecced.getTrends, {
    auth: ctx.authVerifier.internal,
    handler: async ({ auth, input, req, signal }) => {
      const { viewer } = ctx.authVerifier.parseCreds(auth)
      const labelers = ctx.reqLabelers(req)
      const hydrateCtx = await ctx.hydrator.createContext({
        labelers,
        viewer,
        xrpcEndpoint: internal.bsky.unspecced.getTrends.$lxm,
      })
      const headers = noUndefinedVals({
        'accept-language': req.headers['accept-language'],
        ...getAtprotoPassthroughHeaders(req),
      })
      const result = await getTrends(
        {
          ...input.body,
          hydrateCtx,
          headers,
          signal,
        },
        ctx,
      )
      return {
        encoding: 'application/json',
        body: result,
      }
    },
  })
}
