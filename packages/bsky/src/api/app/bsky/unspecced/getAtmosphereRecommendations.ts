import { mapDefined, noUndefinedVals } from '@atproto/common'
import type { Client } from '@atproto/lex-client'
import type {
  $Typed,
  AtUriString,
  DidString,
  NsidString,
} from '@atproto/lex-schema'
import {
  ForbiddenError,
  InvalidRequestError,
  MethodNotImplementedError,
  type Server,
} from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import type { HydrateCtx, Hydrator } from '../../../../hydration/hydrator.js'
import { app, site, social } from '../../../../lexicons/index.js'
import {
  type HydrationFnInput,
  type PresentationFnInput,
  type SkeletonFnInput,
  createPipeline,
  noRules,
} from '../../../../pipeline.js'
import { getAtprotoPassthroughHeaders } from '../../../../util/headers.js'
import { recordUriOf } from '../../../../util/uris.js'
import type { Views } from '../../../../views/index.js'
import type { ExternalRecordView } from '../../../../views/types.js'
import { resHeaders } from '../../../util.js'
import { isAtmosphereContentVisible } from './atmosphere-visibility.js'

/**
 * Each kind has a dedicated Iris source and feedback-only feed. Feedback feeds
 * are hardcoded to production for now.
 */
const SOURCES = {
  articles: {
    collection: site.standard.document.$type,
    toView: (view) =>
      app.bsky.embed.external.viewArticle.$isTypeOf(view) ? view : undefined,
    getSkeleton: async (iris, params, options) => {
      const { articles, recIdStr } = await iris.call(
        app.bsky.unspecced.getAtmosphereExploreArticleRecommendations,
        params,
        options,
      )
      return { items: articles, recIdStr }
    },
    feedUri:
      'at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/atmosphere-articles',
    feedDid: 'did:web:discover.bsky.app',
  },
  publications: {
    collection: site.standard.publication.$type,
    // @NOTE Publications the viewer already subscribes to are not recommended.
    // An unknown subscription state keeps the publication.
    toView: (view) =>
      app.bsky.embed.external.viewArticlePublication.$isTypeOf(view) &&
      !view.viewer?.subscription
        ? view
        : undefined,
    minItems: 3,
    getSkeleton: async (iris, params, options) => {
      const { publications, recIdStr } = await iris.call(
        app.bsky.unspecced.getAtmosphereExplorePublicationRecommendations,
        params,
        options,
      )
      return { items: publications, recIdStr }
    },
    feedUri:
      'at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/atmosphere-publications',
    feedDid: 'did:web:discover.bsky.app',
  },
  galleries: {
    collection: social.grain.gallery.$type,
    toView: (view) =>
      app.bsky.embed.external.viewGallery.$isTypeOf(view) && view.items.length
        ? view
        : undefined,
    getSkeleton: async (iris, params, options) => {
      const { galleries, recIdStr } = await iris.call(
        app.bsky.unspecced.getAtmosphereExploreGalleryRecommendations,
        params,
        options,
      )
      return { items: galleries, recIdStr }
    },
    feedUri:
      'at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/atmosphere-galleries',
    feedDid: 'did:web:discover.bsky.app',
  },
} satisfies Record<string, Source>

type Kind = keyof typeof SOURCES

function isKind(kind: string): kind is Kind {
  return Object.hasOwn(SOURCES, kind)
}

export default function (server: Server, ctx: AppContext) {
  const getRecommendations = createPipeline(
    skeleton,
    hydration,
    noRules,
    presentation,
  )
  server.add(app.bsky.unspecced.getAtmosphereRecommendations, {
    auth: ctx.authVerifier.standardReadOptional(),
    handler: async ({ auth, params, req, signal }) => {
      if (!isKind(params.kind)) {
        throw new InvalidRequestError(
          `Unsupported recommendation kind: ${params.kind}`,
        )
      }
      const viewer = auth.credentials.iss
      const features = ctx.featureGatesClient.scope(
        ctx.featureGatesClient.parseUserContextFromHandler({ viewer, req }),
      )
      if (!features.checkGate(features.Gate.AtmosphereScreenEndpointsEnable)) {
        throw new ForbiddenError('Atmosphere recommendations are not enabled')
      }
      if (!ctx.irisClient) {
        // @NOTE Clients should not retry when Iris is not configured.
        throw new MethodNotImplementedError('Iris agent not available')
      }
      const hydrateCtx = await ctx.hydrator.createContext({
        viewer,
        features,
        labelers: ctx.reqLabelers(req),
        xrpcEndpoint: app.bsky.unspecced.getAtmosphereRecommendations.$lxm,
      })
      const result = await getRecommendations(
        {
          source: SOURCES[params.kind],
          hydrateCtx,
          limit: params.limit,
          headers: noUndefinedVals({
            'accept-language': params.langs?.length
              ? params.langs.join(',')
              : req.headers['accept-language'],
            ...getAtprotoPassthroughHeaders(req),
          }),
          signal,
        },
        {
          hydrator: ctx.hydrator,
          views: ctx.views,
          irisClient: ctx.irisClient,
        },
      )
      return {
        encoding: 'application/json',
        body: result,
        headers: resHeaders({ labelers: hydrateCtx.labelers }),
      }
    },
  })
}

async function skeleton({
  ctx,
  params,
}: SkeletonFnInput<Context, Params>): Promise<SkeletonState> {
  const { items, recIdStr } = await params.source.getSkeleton(
    ctx.irisClient,
    { viewer: params.hydrateCtx.viewer ?? undefined, limit: params.limit },
    { headers: params.headers, signal: params.signal, validateResponse: true },
  )
  // @NOTE Keep the first feedContext for a duplicate root, and do not backfill
  // past the limit when Iris returns unsupported roots.
  const feedContexts = new Map<AtUriString, string | undefined>()
  for (const { uri, feedContext } of items.slice(0, params.limit)) {
    const recordUri = recordUriOf(uri, params.source.collection)
    if (recordUri && !feedContexts.has(recordUri)) {
      feedContexts.set(recordUri, feedContext)
    }
  }
  return {
    items: [...feedContexts].map(([uri, feedContext]) => ({
      uri,
      feedContext,
    })),
    recIdStr,
  }
}

function hydration({
  ctx,
  params,
  skeleton,
}: HydrationFnInput<Context, Params, SkeletonState>) {
  return ctx.hydrator.hydrateEmbedExternalViewFromUris(
    skeleton.items.map(({ uri }) => uri),
    params.hydrateCtx,
    { hydration: 'basic', knownInteractors: true },
  )
}

function presentation({
  ctx,
  params,
  skeleton,
  hydration: state,
}: PresentationFnInput<
  Context,
  Params,
  SkeletonState
>): app.bsky.unspecced.getAtmosphereRecommendations.$OutputBody {
  const items = mapDefined(skeleton.items, ({ uri, feedContext }) => {
    if (!isAtmosphereContentVisible(ctx.views, uri, state)) return
    const externalView = ctx.views.externalRecordView(uri, state)
    const view = externalView && params.source.toView(externalView)
    return view ? { view, feedContext } : undefined
  })
  return {
    items: items.length < (params.source.minItems ?? 0) ? [] : items,
    recIdStr: skeleton.recIdStr,
    feedUri: params.source.feedUri,
    feedDid: params.source.feedDid,
  }
}

type View = app.bsky.unspecced.getAtmosphereRecommendations.Item['view']

type Source = {
  collection: NsidString
  /** Returns the view if it can be shown as this kind of recommendation. */
  toView: (view: $Typed<ExternalRecordView>) => View | undefined
  /** Return no items rather than fewer than this many. */
  minItems?: number
  getSkeleton: (
    iris: Client,
    params: { viewer?: DidString; limit: number },
    options: {
      headers: Record<string, string>
      signal: AbortSignal
      validateResponse: true
    },
  ) => Promise<{
    items: { uri: AtUriString; feedContext?: string }[]
    recIdStr: string
  }>
  /** Feed that receives interaction feedback for this source's batches. */
  feedUri: AtUriString
  /** Service DID of the feed generator, not the DID owning the feed record. */
  feedDid: DidString
}

type Context = {
  hydrator: Hydrator
  views: Views
  irisClient: Client
}

type Params = {
  source: Source
  hydrateCtx: HydrateCtx
  limit: number
  headers: Record<string, string>
  signal: AbortSignal
}

type SkeletonState = {
  items: { uri: AtUriString; feedContext?: string }[]
  recIdStr: string
}
