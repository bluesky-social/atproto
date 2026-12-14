import { InvalidRequestError, type Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { com } from '../../../../lexicons/index.js'

export default function (server: Server, ctx: AppContext) {
  server.add(com.atproto.admin.deleteAccount, {
    auth: ctx.authVerifier.adminTokenOrEntrywayService,
    handler: async ({ input }) => {
      const { did } = input.body
      // Answers once the deletion is recorded: the rest is retried until done
      if (!(await ctx.accountDeleter.delete(did))) {
        // An entryway takes this as a deletion already done
        throw new InvalidRequestError('Account not found', 'AccountNotFound')
      }
    },
  })
}
