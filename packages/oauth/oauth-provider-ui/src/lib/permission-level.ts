import {
  ScopePermissionsTransition,
  listSpacePermissions,
} from '@atproto/oauth-scopes'
import {
  type SpaceAccessLevel,
  buildSpaceAccessRows,
  highestSpaceAccessLevel,
} from './space-access.ts'

/**
 * How much a permission needs the user's attention, on one scale shared by
 * every row of the consent screen. Access at `danger` must be acknowledged
 * before authorizing.
 */
export type PermissionLevel = 'default' | 'caution' | 'danger'

export type ClientTrust = {
  clientTrusted: boolean
  clientFirstParty: boolean
}

/**
 * Full control over the identity can permanently break or steal the account,
 * so it is dangerous unless the provider's own, trusted app asks for it.
 */
export function identityPermissionLevel(
  permissions: ScopePermissionsTransition,
  { clientTrusted, clientFirstParty }: ClientTrust,
): PermissionLevel {
  if (!permissions.allowsIdentity({ attr: '*' })) return 'default'
  return clientTrusted && clientFirstParty ? 'default' : 'danger'
}

export function spacePermissionLevel(
  level: SpaceAccessLevel | null,
): PermissionLevel {
  if (level === 'universal') return 'danger'
  if (level === 'broad') return 'caution'
  return 'default'
}

/**
 * Whether `scope` asks directly for any access at `danger`. Space access a
 * permission set carries never counts: its publisher vouches for it.
 */
export function hasDangerousPermissions(
  scope: string,
  trust: ClientTrust,
): boolean {
  const permissions = new ScopePermissionsTransition(scope)
  if (identityPermissionLevel(permissions, trust) === 'danger') return true

  const rows = buildSpaceAccessRows(listSpacePermissions(permissions.scopes))
  return spacePermissionLevel(highestSpaceAccessLevel(rows)) === 'danger'
}
