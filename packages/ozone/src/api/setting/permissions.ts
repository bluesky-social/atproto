import { AuthRequiredError } from '@atproto/xrpc-server'
import type { AdminTokenOutput, ModeratorOutput } from '../../auth-verifier.js'
import type { Member } from '../../db/schema/member.js'
import { tools } from '../../lexicons/index.js'

const { RoleAdmin, RoleModerator, RoleTriage, RoleVerifier } =
  tools.ozone.team.defs
const instanceManagerRoles = [
  RoleAdmin,
  RoleModerator,
  RoleTriage,
  RoleVerifier,
]

export function getRolesForInstanceOption(
  access: AdminTokenOutput['credentials'] | ModeratorOutput['credentials'],
): readonly Member['role'][] {
  if (access.isAdmin) {
    return instanceManagerRoles
  }
  if (access.isModerator) {
    return [RoleModerator, RoleTriage]
  }
  if (access.isVerifier) {
    return [RoleVerifier]
  }
  if (access.isTriage) {
    return [RoleTriage]
  }
  throw new AuthRequiredError('Not permitted to manage instance settings')
}

export function getManagerRole(role?: string): Member['role'] | null {
  return (
    instanceManagerRoles.find((managerRole) => managerRole === role) ?? null
  )
}
