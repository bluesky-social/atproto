import { TID } from '@atproto/common'
import { MethodNotImplementedError } from '@atproto/xrpc-server'
import type { AppContext } from '../context.js'
import type { app, internal } from '../lexicons/index.js'
import { Namespaces } from '../stash.js'

export async function sendNotification(
  ctx: AppContext,
  { from, to }: internal.bsky.contact.sendNotification.$InputBody,
): Promise<void> {
  // @NOTE the Rolodex client indicates whether contact import support is enabled.
  if (!ctx.rolodexClient) {
    throw new MethodNotImplementedError(
      'This service is not configured to support contact imports.',
    )
  }

  await ctx.stashClient.create({
    actorDid: from,
    namespace: Namespaces.AppBskyContactDefsNotification,
    payload: { from, to } satisfies app.bsky.contact.defs.Notification,
    key: TID.nextStr(),
  })
}
