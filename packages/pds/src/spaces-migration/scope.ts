import { isScopeStringFor } from '@atproto/oauth-scopes'

/**
 * Whether an OAuth token's scope grants access to spaces. The scope has its
 * `include:` permission sets expanded, so a set granting space access counts.
 */
export type GrantsSpaceAccess = (scope: string) => boolean

// `transition:generic` grants no space access, so only `space:` permissions count
export const grantsSpaceAccess: GrantsSpaceAccess = (scope) =>
  // @NOTE Since this is only used to determine if an account should be migrated
  // (low stakes), and the scopes should already have been validated by the
  // oauth-provider, we don't need to check the validity of the scope strings
  // themselves
  scope.split(' ').some((s) => isScopeStringFor(s, 'space'))
