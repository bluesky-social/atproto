import { noUndefinedVals } from '@atproto/common'
import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { getTrends } from '../../../../handlers/getTrends.js'
import { app } from '../../../../lexicons/index.js'
import { getAtprotoPassthroughHeaders } from '../../../../util/headers.js'

export default function (server: Server, ctx: AppContext) {
  server.add(app.bsky.unspecced.getTrends, {
    auth: ctx.authVerifier.standardReadOptional(),
    handler: async ({ auth, params, req, signal }) => {
      const viewer = auth.credentials.iss
      const labelers = ctx.reqLabelers(req)
      const hydrateCtx = await ctx.hydrator.createContext({
        labelers,
        viewer,
        xrpcEndpoint: app.bsky.unspecced.getTrends.$lxm,
      })
      const headers = noUndefinedVals({
        'accept-language': req.headers['accept-language'],
        ...getAtprotoPassthroughHeaders(req),
      })
      const result = await getTrends(
        {
          ...params,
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
