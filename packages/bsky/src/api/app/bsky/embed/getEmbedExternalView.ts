import { type AtUriString, isDidString } from '@atproto/lex-schema'
import { parseAtUriString } from '@atproto/syntax'
import type { Server } from '@atproto/xrpc-server'
import type { ServerConfig } from '../../../../config.js'
import type { AppContext } from '../../../../context.js'
import type {
  HydrateCtx,
  HydrationState,
  Hydrator,
} from '../../../../hydration/hydrator.js'
import { app, site } from '../../../../lexicons/index.js'
import {
  type HydrationFnInput,
  type PresentationFnInput,
  type SkeletonFnInput,
  createPipeline,
  noRules,
} from '../../../../pipeline.js'
import { collectAssociations } from '../../../../util/external/associations.js'
import { getStandardSiteRecordsForUri } from '../../../../util/external/standard-site.js'
import { validateExternalEmbedRecord } from '../../../../util/external/validation.js'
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
  const { ctx, params, skeleton, hydration } = inputs
  const { canonicalUri } = skeleton
  if (!canonicalUri) return {}

  // Every output, unverified ones included, exposes the root, so moderation
  // and blocks apply as they do on the record-view endpoints.
  const root = hydration.externalRecords?.get(canonicalUri)
  if (!isRecordAvailable(root, canonicalUri, hydration, ctx.views)) return {}

  const { associatedRefs, associatedRecords } = collectAssociations(
    canonicalUri,
    hydration,
    ctx.views,
  )

  // @NOTE URL consistency is not website confirmation and must remain
  // independent of renderability.
  const verified = validateExternalEmbedRecord({
    ref: { uri: canonicalUri },
    url: params.url,
    state: hydration,
    safeDomains: ctx.cfg.externalRecordsSafeDomains,
    allowDocumentSubpaths: params.hydrateCtx.features.checkGate(
      params.hydrateCtx.features.Gate.AtmosphereRecordCompatibilityEnable,
      { did: params.hydrateCtx.viewer },
    ),
  })

  if (!verified) {
    return {
      unverifiedAssociatedRefs: associatedRefs,
      unverifiedAssociatedRecords: associatedRecords,
    }
  }

  const data = ctx.views.externalRecordView(canonicalUri, hydration)

  let view: Output['view']
  if (isStandardSiteUri(canonicalUri)) {
    const { document, publication } = getStandardSiteRecordsForUri(
      canonicalUri,
      hydration.externalRecords,
    )
    // Like `data`, a document whose publication is unavailable (e.g. blocked
    // when authored by another account) renders no view at all.
    const standardSiteView =
      !publication ||
      isRecordAvailable(
        publication.info,
        publication.ref.uri,
        hydration,
        ctx.views,
      )
        ? ctx.views.externalEmbedFromStandardSiteRecords({
            document,
            publication,
            state: hydration,
            assumedUrl: params.url,
          })
        : undefined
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
