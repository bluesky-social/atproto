import { mapDefined } from '@atproto/common'
import type { AtUriString } from '@atproto/syntax'
import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { asInvalidRequest } from '../../../../data-plane/index.js'
import { parseString } from '../../../../hydration/util.js'
import { app } from '../../../../lexicons/index.js'
import { clearlyBadCursor, fillPage, resHeaders } from '../../../util.js'

// THIS IS A TEMPORARY UNSPECCED ROUTE
// In the future may take into consideration popularity via likes w/ its own dataplane endpoint.
export default function (server: Server, ctx: AppContext) {
  server.add(app.bsky.unspecced.getPopularFeedGenerators, {
    auth: ctx.authVerifier.standardReadOptional(),
    handler: async ({ auth, params, req, signal }) => {
      const viewer = auth.credentials.iss
      const labelers = ctx.reqLabelers(req)
      const features = ctx.featureGatesClient.scope(
        ctx.featureGatesClient.parseUserContextFromHandler({
          viewer,
          req,
        }),
      )
      const hydrateCtx = await ctx.hydrator.createContext({
        xrpcEndpoint: app.bsky.unspecced.getPopularFeedGenerators.$lxm,
        viewer,
        labelers,
        features,
      })

      if (clearlyBadCursor(params.cursor)) {
        return {
          encoding: 'application/json',
          body: { feeds: [] },
        }
      }

      const query = params.query?.trim() ?? ''
      const result = await fillPage({
        cursor: params.cursor,
        limit: params.limit,
        fetch: async ({ cursor, limit }) => {
          let uris: AtUriString[]
          let nextCursor: string | undefined
          if (query) {
            // Surface InvalidArgument errors as a 400 rather than a 500.
            const res = await ctx.searchClient
              .searchFeedGeneratorsV2(
                {
                  params: {
                    query,
                    viewer: viewer ?? undefined,
                    cursor,
                    limit,
                  },
                },
                { signal },
              )
              .catch(asInvalidRequest())
            uris = res.feedGenerators.map(({ uri }) => uri) as AtUriString[]
            nextCursor = parseString(res.pageInfo?.cursor)
          } else {
            const res = await ctx.dataplane.getSuggestedFeeds(
              {
                actorDid: viewer ?? undefined,
                cursor,
                limit,
              },
              { signal },
            )
            uris = res.uris as AtUriString[]
            nextCursor = parseString(res.cursor)
          }

          const hydration = await ctx.hydrator.hydrateFeedGens(uris, hydrateCtx)
          return {
            feeds: mapDefined(uris, (uri) =>
              ctx.views.feedGenerator(uri, hydration),
            ),
            cursor: nextCursor,
          }
        },
        items: (r) => r.feeds,
      })

      return {
        encoding: 'application/json',
        body: result,
        headers: resHeaders({ labelers: hydrateCtx.labelers }),
      }
    },
  })
}
