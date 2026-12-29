import type express from 'express'
import type { l } from '@atproto/lex-schema'
import { INVALID_HANDLE } from '@atproto/syntax'
import type { ActorAccount } from '../../../../account-manager/helpers/account.js'
import type { CodeDetail } from '../../../../account-manager/helpers/invite.js'
import type { com } from '../../../../lexicons/index.js'

// Output designed to passed as second arg to AtpAgent methods.
// The encoding field here is a quirk of the AtpAgent.
export function authPassthru(
  req: express.Request,
  withEncoding?: false,
): { headers: { authorization: string }; encoding: undefined } | undefined

export function authPassthru(
  req: express.Request,
  withEncoding: true,
):
  | { headers: { authorization: string }; encoding: 'application/json' }
  | undefined

export function authPassthru(req: express.Request, withEncoding?: boolean) {
  if (req.headers.authorization) {
    return {
      headers: { authorization: req.headers.authorization },
      encoding: withEncoding ? 'application/json' : undefined,
    }
  }
}

export function formatAccountInfo(
  account: ActorAccount,
  {
    managesOwnInvites,
    invitedBy,
    invites,
  }: {
    managesOwnInvites: boolean
    invites: Map<string, CodeDetail[]> | CodeDetail[] | undefined
    invitedBy: Record<string, CodeDetail> | undefined
  },
): com.atproto.admin.defs.AccountView {
  let invitesResults: CodeDetail[] | undefined
  if (managesOwnInvites && invites) {
    if (Array.isArray(invites)) {
      invitesResults = invites
    } else {
      invitesResults = invites.get(account.did) || []
    }
  }
  return {
    did: account.did as l.DidString,
    handle: (account.handle ?? INVALID_HANDLE) as l.HandleString,
    email: account.email ?? undefined,
    indexedAt: account.createdAt as l.DatetimeString,
    emailConfirmedAt:
      (account.emailConfirmedAt as l.DatetimeString | undefined) ?? undefined,
    invitedBy: managesOwnInvites ? invitedBy?.[account.did] : undefined,
    invites: invitesResults,
    invitesDisabled: managesOwnInvites
      ? account.invitesDisabled === 1
      : undefined,
    deactivatedAt:
      (account.deactivatedAt as l.DatetimeString | undefined) ?? undefined,
  }
}
