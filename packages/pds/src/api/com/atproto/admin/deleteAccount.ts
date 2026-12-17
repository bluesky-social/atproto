import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { com } from '../../../../lexicons/index.js'

export default function (server: Server, ctx: AppContext) {
  server.add(com.atproto.admin.deleteAccount, {
    auth: ctx.authVerifier.adminTokenOrEntrywayService,
    handler: async ({ input }) => {
      // Answers once the account is gone for requests: its data is removed
      // later. A DID with nothing left to delete answers the same, so that a
      // retry after the data is removed still succeeds.
      await ctx.accountDeleter.delete(input.body.did)
    },
  })
}
