import {
  ScopePermissionsTransition,
  listSpacePermissions,
} from '@atproto/oauth-scopes'
import {
  type SpaceAccessContext,
  type SpaceAccessLevel,
  type SpaceAccessRow,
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
 * The level of each row of the consent screen that can be raised above
 * `default`. `<ScopeDescription />` raises its rows from this record, and
 * {@link hasDangerousPermissions} asks for acknowledgment when any entry is at
 * `danger`, so a row that can be raised must get its level from an entry here.
 */
export type PermissionLevels = {
  identity: PermissionLevel
  /**
   * The spaces asked for directly. Space access a permission set carries
   * never counts: its publisher vouches for it.
   */
  spaces: PermissionLevel
}

export function permissionLevels(
  permissions: ScopePermissionsTransition,
  spaceRows: readonly SpaceAccessRow[],
  trust: ClientTrust,
): PermissionLevels {
  return {
    identity: identityPermissionLevel(permissions, trust),
    spaces: spacePermissionLevel(highestSpaceAccessLevel(spaceRows)),
  }
}

/**
 * Whether `scope` asks for any access the consent screen shows at `danger`.
 * Give it the `context` `<ScopeDescription />` gets, so both rate the same
 * rows.
 */
export function hasDangerousPermissions(
  scope: string,
  trust: ClientTrust,
  context?: SpaceAccessContext,
): boolean {
  const permissions = new ScopePermissionsTransition(scope)
  const spaceRows = buildSpaceAccessRows(
    listSpacePermissions(permissions.scopes),
    context,
  )
  const levels = permissionLevels(permissions, spaceRows, trust)
  return Object.values(levels).includes('danger')
}
