import { dedupeStrs, mapDefined } from '@atproto/common'
import type { AtUriString } from '@atproto/syntax'
import type {
  HydrateCtx,
  HydrationState,
  Hydrator,
} from '../hydration/hydrator.js'
import { createPipeline } from '../pipeline.js'
import { uriToDid as creatorFromUri } from '../util/uris.js'
import type { Views } from '../views/index.js'

type Context = {
  hydrator: Hydrator
  views: Views
}

type Params = {
  uris: AtUriString[]
  hydrateCtx: HydrateCtx
}

type Skeleton = {
  posts: AtUriString[]
}

export const getPosts = createPipeline(
  skeleton,
  hydration,
  noBlocks,
  presentation,
)

async function skeleton({ params }: { params: Params }): Promise<Skeleton> {
  return { posts: dedupeStrs(params.uris) }
}

async function hydration({
  ctx,
  params,
  skeleton,
}: {
  ctx: Context
  params: Params
  skeleton: Skeleton
}) {
  return ctx.hydrator.hydratePosts(
    skeleton.posts.map((uri) => ({ uri })),
    params.hydrateCtx,
  )
}

function noBlocks({
  ctx,
  skeleton,
  hydration,
}: {
  ctx: Context
  skeleton: Skeleton
  hydration: HydrationState
}) {
  skeleton.posts = skeleton.posts.filter((uri) => {
    const creator = creatorFromUri(uri)
    return !ctx.views.viewerBlockExists(creator, hydration)
  })
  return skeleton
}

function presentation({
  ctx,
  skeleton,
  hydration,
}: {
  ctx: Context
  skeleton: Skeleton
  hydration: HydrationState
}) {
  const posts = mapDefined(skeleton.posts, (uri) =>
    ctx.views.post(uri, hydration),
  )
  return { posts }
}
