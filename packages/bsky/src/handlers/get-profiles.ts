import { mapDefined } from '@atproto/common'
import type { DidString } from '@atproto/syntax'
import type {
  HydrateCtx,
  HydrationState,
  Hydrator,
} from '../hydration/hydrator.js'
import { createPipeline, noRules } from '../pipeline.js'
import type { Views } from '../views/index.js'

type Context = {
  hydrator: Hydrator
  views: Views
}

type Params = {
  dids: DidString[]
  socialProof?: DidString[]
  hydrateCtx: HydrateCtx
}

type Skeleton = {
  dids: DidString[]
  socialProofDids: DidString[]
}

export const getProfiles = createPipeline(
  skeleton,
  hydration,
  noRules,
  presentation,
)

async function skeleton({ params }: { params: Params }): Promise<Skeleton> {
  const didSet = new Set(params.dids)
  const socialProofDids = (params.socialProof ?? []).filter((did) =>
    didSet.has(did),
  )
  return { dids: params.dids, socialProofDids }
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
  return ctx.hydrator.hydrateProfilesDetailed(
    skeleton.dids,
    params.hydrateCtx,
    {
      knownFollowersDids: skeleton.socialProofDids,
      activitySubscriptions: true,
    },
  )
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
  const profiles = mapDefined(skeleton.dids, (did) =>
    ctx.views.profileDetailed(did, hydration),
  )
  return { profiles }
}
