import { mapDefined, noUndefinedVals } from '@atproto/common'
import type { AtUriString } from '@atproto/lex-schema'
import {
  ForbiddenError,
  MethodNotImplementedError,
  type Server,
} from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { app, site, social } from '../../../../lexicons/index.js'
import { getAtprotoPassthroughHeaders } from '../../../../util/headers.js'
import { recordUriOf } from '../../../../util/uris.js'
import { resHeaders } from '../../../util.js'
import { isAtmosphereContentVisible } from './atmosphere-visibility.js'

export default function (server: Server, ctx: AppContext) {
  server.add(app.bsky.unspecced.getAtmosphereRecommendedActivity, {
    auth: ctx.authVerifier.standardReadOptional(),
    handler: async ({ auth, params, req, signal }) => {
      const viewer = auth.credentials.iss
      const features = ctx.featureGatesClient.scope(
        ctx.featureGatesClient.parseUserContextFromHandler({ viewer, req }),
      )
      if (!features.checkGate(features.Gate.AtmosphereScreenEndpointsEnable)) {
        throw new ForbiddenError(
          'Atmosphere recommended activity is not enabled',
        )
      }
      if (!ctx.irisClient) {
        // @NOTE Clients should not retry when Iris is not configured.
        throw new MethodNotImplementedError('Iris agent not available')
      }
      const hydrateCtx = await ctx.hydrator.createContext({
        viewer,
        features,
        labelers: ctx.reqLabelers(req),
        xrpcEndpoint: app.bsky.unspecced.getAtmosphereRecommendedActivity.$lxm,
      })
      const irisParams = { viewer: viewer ?? undefined, limit: params.limit }
      const options = {
        headers: noUndefinedVals({
          'accept-language': params.langs?.length
            ? params.langs.join(',')
            : req.headers['accept-language'],
          ...getAtprotoPassthroughHeaders(req),
        }),
        signal,
        validateResponse: true,
      }
      let recommendations: {
        items: { uri: AtUriString; feedContext?: string }[]
        recIdStr: string
      }
      if (params.kind === 'article') {
        const result = await ctx.irisClient.call(
          app.bsky.unspecced.getAtmosphereExploreArticleRecommendations,
          irisParams,
          options,
        )
        recommendations = {
          items: result.articles,
          recIdStr: result.recIdStr,
        }
      } else if (params.kind === 'gallery') {
        const result = await ctx.irisClient.call(
          app.bsky.unspecced.getAtmosphereExploreGalleryRecommendations,
          irisParams,
          options,
        )
        recommendations = {
          items: result.galleries,
          recIdStr: result.recIdStr,
        }
      } else if (params.kind === 'publication') {
        const result = await ctx.irisClient.call(
          app.bsky.unspecced.getAtmosphereExplorePublicationRecommendations,
          irisParams,
          options,
        )
        recommendations = {
          items: result.publications,
          recIdStr: result.recIdStr,
        }
      } else {
        recommendations = await ctx.irisClient.call(
          app.bsky.unspecced.getAtmosphereActivityRecommendations,
          irisParams,
          options,
        )
      }
      const feedContexts = new Map<AtUriString, string | undefined>()
      for (const { uri, feedContext } of recommendations.items.slice(
        0,
        params.limit,
      )) {
        const recordUri =
          (!params.kind || params.kind === 'article'
            ? recordUriOf(uri, site.standard.document.$type)
            : undefined) ??
          (!params.kind || params.kind === 'gallery'
            ? recordUriOf(uri, social.grain.gallery.$type)
            : undefined) ??
          (!params.kind || params.kind === 'publication'
            ? recordUriOf(uri, site.standard.publication.$type)
            : undefined)
        if (recordUri && !feedContexts.has(recordUri)) {
          feedContexts.set(recordUri, feedContext)
        }
      }
      const uris = [...feedContexts.keys()]
      const state = await ctx.hydrator.hydrateEmbedExternalViewFromUris(
        uris,
        hydrateCtx,
        { hydration: 'basic', knownInteractors: true },
      )
      const items = mapDefined(uris, (uri) => {
        if (!isAtmosphereContentVisible(ctx.views, uri, state)) return
        const view = ctx.views.externalRecordView(uri, state)
        if (!view) return
        const feedContext = feedContexts.get(uri)
        if (app.bsky.embed.external.viewGallery.$isTypeOf(view)) {
          return view.items.length ? { view, feedContext } : undefined
        }
        return app.bsky.embed.external.viewArticle.$isTypeOf(view) ||
          app.bsky.embed.external.viewArticlePublication.$isTypeOf(view)
          ? { view, feedContext }
          : undefined
      })
      return {
        encoding: 'application/json',
        body: { items, recIdStr: recommendations.recIdStr },
        headers: resHeaders({ labelers: hydrateCtx.labelers }),
      }
    },
  })
}
