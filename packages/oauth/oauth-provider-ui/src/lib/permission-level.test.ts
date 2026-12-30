import { describe, expect, it, test } from 'vitest'
import {
  ScopePermissionsTransition,
  listSpacePermissions,
} from '@atproto/oauth-scopes'
import {
  type ClientTrust,
  hasDangerousPermissions,
  permissionLevels,
} from './permission-level.ts'
import {
  type SpaceAccessContext,
  buildSpaceAccessRows,
} from './space-access.ts'

const thirdParty = { clientTrusted: false, clientFirstParty: false }
const firstParty = { clientTrusted: true, clientFirstParty: true }

describe(hasDangerousPermissions, () => {
  it('flags full control over the identity', () => {
    expect(hasDangerousPermissions('atproto identity:*', thirdParty)).toBe(true)
  })

  it("trusts the provider's own app with the identity", () => {
    expect(hasDangerousPermissions('atproto identity:*', firstParty)).toBe(
      false,
    )
  })

  // The identity is only trusted to an app that is both trusted and
  // first-party.
  test.each([
    { note: 'a trusted third-party app', trusted: true, firstParty: false },
    { note: 'an untrusted first-party app', trusted: false, firstParty: true },
  ])('flags the identity for $note', ({ trusted, firstParty }) => {
    expect(
      hasDangerousPermissions('atproto identity:*', {
        clientTrusted: trusted,
        clientFirstParty: firstParty,
      }),
    ).toBe(true)
  })

  it('leaves changing the handle alone', () => {
    expect(hasDangerousPermissions('atproto identity:handle', thirdParty)).toBe(
      false,
    )
  })

  it('flags every space on the network, whoever asks', () => {
    expect(hasDangerousPermissions('space:*?authority=*', thirdParty)).toBe(
      true,
    )
    expect(
      hasDangerousPermissions(
        'space:*?authority=*&action=read_self',
        firstParty,
      ),
    ).toBe(true)
  })

  it('leaves narrower space access to the row', () => {
    expect(
      hasDangerousPermissions(
        'space:com.example.forum?authority=*',
        thirdParty,
      ),
    ).toBe(false)
    expect(
      hasDangerousPermissions('space:*?authority=did:plc:abc123', thirdParty),
    ).toBe(false)
  })

  it('leaves ordinary requests alone', () => {
    expect(
      hasDangerousPermissions(
        'atproto transition:generic transition:chat.bsky',
        thirdParty,
      ),
    ).toBe(false)
  })
})

// The levels `<ScopeDescription />` raises its rows to.
const levelsOf = (
  scope: string,
  trust: ClientTrust,
  context?: SpaceAccessContext,
) => {
  const permissions = new ScopePermissionsTransition(scope)
  const spaceRows = buildSpaceAccessRows(
    listSpacePermissions(permissions.scopes),
    context,
  )
  return permissionLevels(permissions, spaceRows, trust)
}

describe(permissionLevels, () => {
  test.each([
    {
      note: 'ordinary access',
      scope: 'atproto transition:generic',
      identity: 'default',
      spaces: 'default',
    },
    {
      note: 'full control over the identity',
      scope: 'atproto identity:*',
      identity: 'danger',
      spaces: 'default',
    },
    {
      note: 'the spaces of one authority',
      scope: 'space:*?authority=did:plc:abc123',
      identity: 'default',
      spaces: 'default',
    },
    {
      note: 'one space type anywhere',
      scope: 'space:com.example.forum?authority=*',
      identity: 'default',
      spaces: 'caution',
    },
    {
      note: "the user's own spaces",
      scope: 'space:*?authority=self',
      identity: 'default',
      spaces: 'caution',
    },
    {
      note: 'every space on the network',
      scope: 'space:*?authority=*',
      identity: 'default',
      spaces: 'danger',
    },
  ])('rates $note', ({ scope, identity, spaces }) => {
    expect(levelsOf(scope, thirdParty)).toEqual({ identity, spaces })
  })

  it("rates a grant on the user's DID as one on their own spaces", () => {
    const scope = 'space:*?authority=did:plc:abc123'
    expect(
      levelsOf(scope, thirdParty, { userDid: 'did:plc:abc123' }).spaces,
    ).toBe('caution')
  })
})
