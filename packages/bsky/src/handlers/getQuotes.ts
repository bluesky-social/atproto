import { mapDefined } from '@atproto/common'
import type { AtUriString } from '@atproto/syntax'
import { clearlyBadCursor } from '../api/util.js'
import type {
  HydrateCtx,
  HydrationState,
  Hydrator,
} from '../hydration/hydrator.js'
import { parseString } from '../hydration/util.js'
import type { app } from '../lexicons/index.js'
import { createPipeline } from '../pipeline.js'
import { uriToDid } from '../util/uris.js'
import type { Views } from '../views/index.js'

const skeleton = async (inputs: {
  ctx: Context
  params: Params
}): Promise<Skeleton> => {
  const { ctx, params } = inputs
  if (clearlyBadCursor(params.cursor)) {
    return { uris: [] }
  }
  const quotesRes = await ctx.hydrator.dataplane.getQuotesBySubjectSorted({
    subject: { uri: params.uri, cid: params.cid },
    cursor: params.cursor,
    limit: params.limit,
    sort: params.sort,
  })
  return {
    uris: quotesRes.uris as AtUriString[],
    cursor: parseString(quotesRes.cursor),
  }
}

const hydration = async (inputs: {
  ctx: Context
  params: Params
  skeleton: Skeleton
}): Promise<HydrationState> => {
  const { ctx, params, skeleton } = inputs
  return await ctx.hydrator.hydratePosts(
    skeleton.uris.map((uri) => ({ uri })),
    params.hydrateCtx,
  )
}

const noBlocksOrNeedsReview = (inputs: {
  ctx: Context
  skeleton: Skeleton
  hydration: HydrationState
}) => {
  const { ctx, skeleton, hydration } = inputs
  skeleton.uris = skeleton.uris.filter((uri) => {
    const authorDid = uriToDid(uri)
    return (
      !ctx.views.viewerBlockExists(authorDid, hydration) &&
      (hydration.ctx?.include3pBlocks ||
        !hydration.postBlocks?.get(uri)?.embed) &&
      ctx.views.viewerSeesNeedsReview({ did: authorDid, uri }, hydration)
    )
  })
  return skeleton
}

const presentation = (inputs: {
  ctx: Context
  params: Params
  skeleton: Skeleton
  hydration: HydrationState
}) => {
  const { ctx, params, skeleton, hydration } = inputs
  const postViews = mapDefined(skeleton.uris, (uri) => {
    return ctx.views.post(uri, hydration)
  })
  return {
    posts: postViews,
    cursor: skeleton.cursor,
    uri: params.uri,
    cid: params.cid,
  }
}

type Context = {
  hydrator: Hydrator
  views: Views
}

type Params = app.bsky.feed.getQuotes.$Params & { hydrateCtx: HydrateCtx }

type Skeleton = {
  uris: AtUriString[]
  cursor?: string
}

export const getQuotes = createPipeline(
  skeleton,
  hydration,
  noBlocksOrNeedsReview,
  presentation,
)
