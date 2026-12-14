import { type AtUriString, isDidString } from '@atproto/lex-schema'
import { parseAtUriString } from '@atproto/syntax'
import type { Server } from '@atproto/xrpc-server'
import type { ServerConfig } from '../../../../config.js'
import type { AppContext } from '../../../../context.js'
import type { ExternalRecords } from '../../../../hydration/external.js'
import type {
  HydrateCtx,
  HydrationState,
  Hydrator,
} from '../../../../hydration/hydrator.js'
import { HydrationMap } from '../../../../hydration/util.js'
import { app, site } from '../../../../lexicons/index.js'
import {
  type HydrationFnInput,
  type PresentationFnInput,
  type SkeletonFnInput,
  createPipeline,
  noRules,
} from '../../../../pipeline.js'
import { collectAssociations } from '../../../../util/external/associations.js'
import { getSiteStandardRecordsForUri } from '../../../../util/external/lexicons/site-standard.js'
import { validateExternalEmbed } from '../../../../util/external/validation.js'
import { isRecordAvailable } from '../../../../views/external.js'
import type { Views } from '../../../../views/index.js'
import { resHeaders } from '../../../util.js'

export default function (server: Server, ctx: AppContext) {
  const getEmbedExternalView = createPipeline(
    skeleton,
    hydration,
    noRules,
    presentation,
  )
  server.add(app.bsky.embed.getEmbedExternalView, {
    auth: ctx.authVerifier.standardReadOptional(),
    handler: async ({ params, auth, req }) => {
      const viewer = auth.credentials.iss
      const labelers = ctx.reqLabelers(req)
      const hydrateCtx = await ctx.hydrator.createContext({
        labelers,
        viewer,
        xrpcEndpoint: app.bsky.embed.getEmbedExternalView.$lxm,
      })
      const result = await getEmbedExternalView({ ...params, hydrateCtx }, ctx)
      return {
        encoding: 'application/json',
        body: result,
        headers: resHeaders({ labelers: hydrateCtx.labelers }),
      }
    },
  })
}

const skeleton = async (
  inputs: SkeletonFnInput<Context, Params>,
): Promise<Skeleton> => {
  return { canonicalUri: normalizeCanonicalUri(inputs.params) }
}

const hydration = async (
  inputs: HydrationFnInput<Context, Params, Skeleton>,
): Promise<HydrationState> => {
  const { ctx, params, skeleton } = inputs
  if (!skeleton.canonicalUri) return { ctx: params.hydrateCtx }
  return ctx.hydrator.hydrateEmbedExternalViewFromUris(
    [skeleton.canonicalUri],
    params.hydrateCtx,
    { knownInteractors: true },
  )
}

const presentation = (
  inputs: PresentationFnInput<Context, Params, Skeleton>,
): Output => {
  const { ctx, params, skeleton } = inputs
  const { canonicalUri } = skeleton
  if (!canonicalUri) return {}

  // Records the viewer can't see must be indistinguishable from missing ones
  // in every output, validation errors included, so drop them up front.
  const hydration = withoutUnavailableRecords(inputs.hydration, ctx.views)

  const validation = validateExternalEmbed({
    surface: 'compose',
    ref: { uri: canonicalUri },
    url: params.url,
    state: hydration,
    safeDomains: ctx.cfg.externalRecordsSafeDomains,
  })

  const { associatedRefs, associatedRecords } = collectAssociations(
    canonicalUri,
    hydration,
    ctx.views,
  )

  if (validation.status === 'fail') {
    return {
      unverifiedAssociatedRefs: associatedRefs.length
        ? associatedRefs
        : undefined,
      unverifiedAssociatedRecords: associatedRecords.length
        ? associatedRecords
        : undefined,
      validationErrors: validation.errors,
    }
  }

  const data = ctx.views.externalRecordView(canonicalUri, hydration)

  let view: Output['view']
  if (isStandardSiteUri(canonicalUri)) {
    const standardSiteRecords = getSiteStandardRecordsForUri(
      canonicalUri,
      hydration.externalRecords,
    )
    const standardSiteView = ctx.views.externalEmbedFromStandardSiteRecords({
      document: standardSiteRecords.document,
      publication: standardSiteRecords.publication,
      state: hydration,
      assumedUrl: params.url,
    })
    if (standardSiteView) {
      view = app.bsky.embed.external.view.$build({
        external: {
          ...standardSiteView,
          uri: params.url,
          associatedRefs: associatedRefs,
        },
      })
    }
  }

  return {
    view,
    data,
    associatedRefs: associatedRefs,
    associatedRecords: associatedRecords,
  }
}

/** Null out external records that `isRecordAvailable` rejects, e.g. blocks. */
const withoutUnavailableRecords = (
  state: HydrationState,
  views: Views,
): HydrationState => {
  const externalRecords: ExternalRecords = new HydrationMap()
  for (const [uri, info] of state.externalRecords ?? []) {
    const available = isRecordAvailable(info, uri, state, views)
    externalRecords.set(uri, available ? info : null)
  }
  return { ...state, externalRecords }
}

type RecordUri = { uri: AtUriString; collection: string }

/** A complete DID-based record URI: record key present, no fragment. */
const parseRecordUri = (value: string): RecordUri | undefined => {
  const parsed = parseAtUriString(value)
  if (
    parsed.success &&
    isDidString(parsed.value.authority) &&
    parsed.value.collection &&
    parsed.value.rkey &&
    !parsed.value.hash
  ) {
    return { uri: value as AtUriString, collection: parsed.value.collection }
  }
  return undefined
}

const isStandardSiteUri = (uri: AtUriString): boolean => {
  const collection = parseRecordUri(uri)?.collection
  return (
    collection === site.standard.document.$type ||
    collection === site.standard.publication.$type
  )
}

/**
 * Reduce the request to one record URI. An explicit `canonicalUri` wins and
 * is never retried with `uris`. Otherwise the legacy `uris` input selects the
 * first Standard.site document, or else the first publication, regardless of
 * array order. No I/O: selection depends only on the supplied URIs.
 */
const normalizeCanonicalUri = (params: Params): AtUriString | undefined => {
  if (params.canonicalUri !== undefined) {
    return parseRecordUri(params.canonicalUri)?.uri
  }
  const candidates = (params.uris ?? []).flatMap((value) => {
    const parsed = parseRecordUri(value)
    return parsed ? [parsed] : []
  })
  const preferred =
    candidates.find((c) => c.collection === site.standard.document.$type) ??
    candidates.find((c) => c.collection === site.standard.publication.$type)
  return preferred?.uri
}

type Context = {
  hydrator: Hydrator
  views: Views
  cfg: Pick<ServerConfig, 'externalRecordsSafeDomains'>
}

type Params = app.bsky.embed.getEmbedExternalView.$Params & {
  hydrateCtx: HydrateCtx
}

type Skeleton = {
  canonicalUri?: AtUriString
}

type Output = app.bsky.embed.getEmbedExternalView.$OutputBody
