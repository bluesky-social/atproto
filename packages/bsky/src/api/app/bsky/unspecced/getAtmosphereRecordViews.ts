import { InvalidRequestError, type Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { genericRecordKey } from '../../../../hydration/external.js'
import type { HydrationState } from '../../../../hydration/hydrator.js'
import type { ItemRef } from '../../../../hydration/util.js'
import { app } from '../../../../lexicons/index.js'
import { collectAssociations } from '../../../../util/external/associations.js'
import { isCompleteRecordUri } from '../../../../util/uris.js'
import { isRecordAvailable } from '../../../../views/external.js'
import { resHeaders } from '../../../util.js'

export default function (server: Server, ctx: AppContext) {
  server.add(app.bsky.unspecced.getAtmosphereRecordViews, {
    auth: ctx.authVerifier.standardRead(),
    handler: async ({ input, auth, req }) => {
      const refs = input.body.records
      for (const { uri } of refs) {
        if (!isCompleteRecordUri(uri)) {
          throw new InvalidRequestError(
            'records must contain complete DID-based record URIs',
          )
        }
      }
      const { viewer, includeTakedowns, include3pBlocks, skipViewerBlocks } =
        ctx.authVerifier.parseCreds(auth)
      const hydrateCtx = await ctx.hydrator.createContext({
        labelers: ctx.reqLabelers(req),
        viewer,
        includeTakedowns,
        include3pBlocks,
        skipViewerBlocks,
        xrpcEndpoint: app.bsky.unspecced.getAtmosphereRecordViews.$lxm,
      })
      const state = await ctx.hydrator.hydrateEmbedExternalViewFromRefs(
        refs,
        hydrateCtx,
        { hydration: 'basic', knownInteractors: true },
      )
      return {
        encoding: 'application/json',
        body: { views: refs.map((ref) => recordView(ref, state, ctx)) },
        headers: resHeaders({ labelers: hydrateCtx.labelers }),
      }
    },
  })
}

function recordView(
  { uri, cid }: ItemRef,
  state: HydrationState,
  ctx: AppContext,
): app.bsky.unspecced.getAtmosphereRecordViews.RecordView {
  const root =
    cid === undefined
      ? state.externalRecords?.get(uri)
      : state.externalRecordsByRef?.get(genericRecordKey({ uri, cid }))
  if (!isRecordAvailable(root, uri, state, ctx.views)) return {}

  return {
    view: ctx.views.externalRecordView(uri, state, undefined, cid),
    ...collectAssociations(uri, state, ctx.views, root),
  }
}
