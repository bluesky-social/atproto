import { DAY, HOUR } from '@atproto/common'
import { isValidDid } from '@atproto/syntax'
import { ForbiddenError, type Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { com } from '../../../../lexicons/index.js'
import { toSpaceRef } from './util.js'

export default function (server: Server, ctx: AppContext) {
  server.add(com.atproto.space.notifyCredentialsRevoked, {
    auth: ctx.authVerifier.serviceAuth,
    // Per sender, as on notifyRepoUpdate: any DID can be the authority of its own
    // spaces, and each request writes up to 100 rows to the account DB.
    rateLimit: [
      {
        durationMs: HOUR,
        points: 1500,
        calcKey: ({ auth }) => auth.credentials.iss,
      },
      {
        durationMs: DAY,
        points: 10000,
        calcKey: ({ auth }) => auth.credentials.iss,
      },
    ],
    handler: async ({ input: { body }, auth }) => {
      const { space, credentials } = body
      const { spaceDid } = toSpaceRef(space)
      if (auth.credentials.iss !== spaceDid) {
        throw new ForbiddenError('Revocation issuer is not the space authority')
      }
      const { aud } = auth.credentials
      const account = isValidDid(aud)
        ? await ctx.accountManager.getAccount(aud, {
            includeDeactivated: true,
            includeTakenDown: true,
          })
        : null
      if (!account) {
        throw new ForbiddenError(
          'Revocation audience does not match a repo hosted here',
        )
      }

      await ctx.accountManager.addRevokedSpaceCredentials(space, credentials)
      ctx.backgroundQueue.add(async () => {
        await ctx.accountManager.deleteExpiredRevokedSpaceCredentials()
      })
    },
  })
}
