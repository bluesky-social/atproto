import type { Hydrator } from '../hydration/hydrator.js'
import { app } from '../lexicons/index.js'

export async function getRelationships(
  params: app.bsky.graph.getRelationships.$Params,
  ctx: { hydrator: Hydrator },
) {
  const { others = [] } = params

  const [actor] = await ctx.hydrator.actor.getDids([params.actor])
  if (!actor || others.length < 1) {
    return {
      actor,
      relationships: others.map((actor) => {
        return app.bsky.graph.defs.notFoundActor.$build({
          actor,
          notFound: true,
        })
      }),
    }
  }

  const res = await ctx.hydrator.actor.getProfileViewerStatesNaive(
    others,
    actor,
  )

  const relationships = others.map((actor) => {
    const subject = res.get(actor)
    return subject
      ? app.bsky.graph.defs.relationship.$build({
          did: subject.did,
          following: subject.following,
          followedBy: subject.followedBy,
          blocking: subject.blocking,
          blockedBy: subject.blockedBy,
          blockingByList: subject.blockingByList,
          blockedByList: subject.blockedByList,
        })
      : app.bsky.graph.defs.notFoundActor.$build({
          actor,
          notFound: true,
        })
  })

  return { actor, relationships }
}
