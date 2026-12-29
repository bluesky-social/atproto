import { InvalidRequestError, type Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { com } from '../../../../lexicons/index.js'
import { formatAccountInfo } from './util.js'

export default function (server: Server, ctx: AppContext) {
  server.add(com.atproto.admin.getAccountInfo, {
    auth: ctx.authVerifier.moderator,
    handler: async ({ params }) => {
      const managesOwnInvites = !ctx.cfg.entryway
      const loadHistory = managesOwnInvites && ctx.cfg.invites.required
      const [account, invites, invitedBy] = await Promise.all([
        ctx.accountManager.getAccount(params.did, {
          includeDeactivated: true,
          includeTakenDown: true,
        }),
        loadHistory
          ? ctx.accountManager.getAccountInvitesCodes(params.did)
          : undefined,
        loadHistory
          ? ctx.accountManager.getInvitedByForAccounts([params.did])
          : undefined,
      ])
      if (!account) {
        throw new InvalidRequestError('Account not found', 'NotFound')
      }
      return {
        encoding: 'application/json' as const,
        body: formatAccountInfo(account, {
          managesOwnInvites,
          invitedBy,
          invites,
        }),
      }
    },
  })
}
