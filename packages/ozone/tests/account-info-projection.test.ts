import { describe, expect, it } from 'vitest'
import type { DidString, HandleString } from '@atproto/lex-schema'
import {
  addAccountInfoToRepoView,
  addAccountInfoToRepoViewDetail,
} from '../src/api/util.js'
import type { com, tools } from '../src/lexicons/index.js'

const did = 'did:web:example.com' as DidString
const indexedAt = '2026-12-03T12:00:00.000Z'
const invite = {
  code: 'private-invite-code',
  available: 1,
  disabled: false,
  forAccount: did,
  createdBy: did,
  createdAt: indexedAt,
  uses: [],
}
const accountInfo = {
  did,
  handle: 'example.com' as HandleString,
  indexedAt,
  email: 'private@example.com',
  invitedBy: invite,
  invites: [invite],
  invitesDisabled: true,
  inviteNote: 'private invitation note',
  threatSignatures: [{ property: 'lastSigninIp', value: '192.0.2.42' }],
  deactivatedAt: indexedAt,
  emailConfirmedAt: indexedAt,
  futurePrivateField: 'do not forward unknown upstream fields',
} as com.atproto.admin.defs.AccountView & { futurePrivateField: string }
const repoView = {
  did,
  handle: accountInfo.handle,
  indexedAt,
  relatedRecords: [],
  moderation: {},
} as tools.ozone.moderation.defs.RepoView

const privateFields = [
  'email',
  'invitedBy',
  'invites',
  'invitesDisabled',
  'inviteNote',
  'threatSignatures',
  'futurePrivateField',
]

describe('account info in Ozone repo views', () => {
  it('omits private upstream fields for triage and verifier views', () => {
    expect(accountInfo.threatSignatures).toHaveLength(1)
    expect(accountInfo.invites).toHaveLength(1)

    for (const view of [
      addAccountInfoToRepoView(repoView, accountInfo),
      addAccountInfoToRepoViewDetail(repoView, accountInfo),
    ]) {
      const serialized = JSON.parse(JSON.stringify(view))
      for (const field of privateFields) {
        expect(serialized).not.toHaveProperty(field)
      }
      expect(serialized.did).toBe(did)
      expect(serialized.deactivatedAt).toBe(indexedAt)
    }
  })

  it('retains full-moderator account details without forwarding unknown fields', () => {
    const listView = addAccountInfoToRepoView(repoView, accountInfo, true)
    const detailView = addAccountInfoToRepoViewDetail(
      repoView,
      accountInfo,
      true,
    )

    for (const view of [listView, detailView]) {
      expect(view.email).toBe(accountInfo.email)
      expect(view.threatSignatures).toEqual(accountInfo.threatSignatures)
      expect(view.invitedBy).toEqual(invite)
      expect(view.inviteNote).toBe(accountInfo.inviteNote)
      expect(view.invitesDisabled).toBe(true)
      expect(view).not.toHaveProperty('futurePrivateField')
    }
    expect(detailView.invites).toEqual([invite])
    expect(detailView.emailConfirmedAt).toBe(indexedAt)
  })
})
