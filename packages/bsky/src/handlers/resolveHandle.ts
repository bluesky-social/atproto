import { InvalidRequestError } from '@atproto/xrpc-server'
import type { Hydrator } from '../hydration/hydrator.js'
import type { com } from '../lexicons/index.js'

export async function resolveHandle(
  params: com.atproto.identity.resolveHandle.$Params,
  ctx: { hydrator: Hydrator },
) {
  const [did] = await ctx.hydrator.actor.getDids([params.handle], {
    lookupUnidirectional: true,
  })
  if (!did) {
    throw new InvalidRequestError('Unable to resolve handle')
  }

  return { did }
}
