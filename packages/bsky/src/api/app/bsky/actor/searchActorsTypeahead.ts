import { mapDefined } from '@atproto/common'
import type { DidString } from '@atproto/lex-schema'
import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import {
  type DataPlaneClient,
  asInvalidRequest,
} from '../../../../data-plane/index.js'
import type { HydrateCtx, Hydrator } from '../../../../hydration/hydrator.js'
import { app } from '../../../../lexicons/index.js'
import {
  type HydrationFnInput,
  type PresentationFnInput,
  type RulesFnInput,
  type SkeletonFnInput,
  createPipeline,
} from '../../../../pipeline.js'
import type { ProhibitedTerms } from '../../../../prohibited-terms.js'
import type { Views } from '../../../../views/index.js'
import { resHeaders } from '../../../util.js'

export default function (server: Server, ctx: AppContext) {
  const searchActorsTypeahead = createPipeline(
    skeleton,
    hydration,
    noBlocks,
    presentation,
  )
  server.add(app.bsky.actor.searchActorsTypeahead, {
    auth: ctx.authVerifier.standardReadOrModServiceOptional(),
    handler: async ({ params, auth, req, signal }) => {
      const viewer = auth.credentials.iss
      const labelers = ctx.reqLabelers(req)
      const hydrateCtx = await ctx.hydrator.createContext({
        xrpcEndpoint: app.bsky.actor.searchActorsTypeahead.$lxm,
        labelers,
        viewer,
        features: ctx.featureGatesClient.scope(
          ctx.featureGatesClient.parseUserContextFromHandler({
            viewer,
            req,
          }),
        ),
      })
      const results = await searchActorsTypeahead(
        {
          ...params,
          hydrateCtx,
          signal,
        },
        ctx,
      )
      return {
        encoding: 'application/json',
        body: results,
        headers: resHeaders({ labelers: hydrateCtx.labelers }),
      }
    },
  })
}

const skeleton = async (
  inputs: SkeletonFnInput<Context, Params>,
): Promise<Skeleton> => {
  const { ctx, params } = inputs
  const { typeaheadClient, typeaheadProhibitedTerms, searchClient } = ctx
  const { features } = params.hydrateCtx
  const term = params.q ?? params.term ?? ''

  // @TODO
  // add typeahead option
  // add hits total

  let client = searchClient
  if (
    typeaheadClient &&
    features.checkGate(features.Gate.TypeaheadServiceEnable)
  ) {
    // @NOTE The Search service applies prohibited terms itself; the typeahead
    // service doesn't, so they're checked here before calling it.
    if (typeaheadProhibitedTerms?.isBlocked(term)) return { dids: [] }
    // @NOTE No fallback to the Search service when the typeahead service fails:
    // that would load the Search service exactly when the typeahead service is overloaded.
    client = typeaheadClient
  }

  // Surface InvalidArgument errors as a 400 rather than a 500.
  const res = await client
    .searchActorsTypeahead(
      {
        params: {
          query: term,
          viewer: params.hydrateCtx.viewer ?? undefined,
          limit: params.limit,
        },
      },
      { signal: params.signal },
    )
    .catch(asInvalidRequest())
  return {
    dids: res.actors.map(({ did }) => did as DidString),
  }
}

const hydration = async (
  inputs: HydrationFnInput<Context, Params, Skeleton>,
) => {
  const { ctx, params, skeleton } = inputs
  return ctx.hydrator.hydrateProfilesBasic(skeleton.dids, params.hydrateCtx)
}

const noBlocks = (inputs: RulesFnInput<Context, Params, Skeleton>) => {
  const { ctx, skeleton, hydration, params } = inputs
  skeleton.dids = skeleton.dids.filter((did) => {
    const actor = hydration.actors?.get(did)
    if (!actor) return false
    // Always display exact matches so that users can find profiles that they have blocked
    const term = (params.q ?? params.term ?? '').toLowerCase()
    const isExactMatch = actor.handle?.toLowerCase() === term
    return isExactMatch || !ctx.views.viewerBlockExists(did, hydration)
  })
  return skeleton
}

const presentation = (
  inputs: PresentationFnInput<Context, Params, Skeleton>,
) => {
  const { ctx, skeleton, hydration } = inputs
  const actors = mapDefined(skeleton.dids, (did) =>
    ctx.views.profileBasic(did, hydration),
  )
  return {
    actors,
  }
}

type Context = {
  searchClient: DataPlaneClient
  typeaheadClient?: DataPlaneClient
  typeaheadProhibitedTerms?: ProhibitedTerms
  hydrator: Hydrator
  views: Views
}

type Params = app.bsky.actor.searchActorsTypeahead.$Params & {
  hydrateCtx: HydrateCtx
  signal: AbortSignal
}

type Skeleton = {
  dids: DidString[]
}
