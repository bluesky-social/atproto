import type { Server } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { com } from '../../../../lexicons/index.js'
import { formatAccountInfo } from './util.js'

export default function (server: Server, ctx: AppContext) {
  server.add(com.atproto.admin.getAccountInfos, {
    auth: ctx.authVerifier.moderator,
    handler: async ({ params }) => {
      const managesOwnInvites = !ctx.cfg.entryway
      const loadHistory =
        managesOwnInvites && params.includeInviteHistory !== false
      const [accounts, invites, invitedBy] = await Promise.all([
        ctx.accountManager.getAccounts(params.dids, {
          includeDeactivated: true,
          includeTakenDown: true,
        }),
        loadHistory
          ? ctx.accountManager.getAccountsInvitesCodes(params.dids)
          : undefined,
        loadHistory
          ? ctx.accountManager.getInvitedByForAccounts(params.dids)
          : undefined,
      ])

      const infos = Array.from(accounts.values()).map((account) => {
        return formatAccountInfo(account, {
          managesOwnInvites,
          invitedBy,
          invites,
        })
      })

      return {
        encoding: 'application/json' as const,
        body: { infos },
      }
    },
  })
}
