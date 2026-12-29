import type { SpacePermission } from '@atproto/oauth-scopes'
import { type AtprotoDid, isAtprotoDid } from '@atproto-labs/did-resolver'
import {
  type AtprotoIdentityResolver,
  HANDLE_INVALID,
  type NormalizedHandle,
} from '@atproto-labs/identity-resolver'

/**
 * Resolves the DID authorities `permissions` name to their verified handles,
 * so the consent screen can say "spaces on protocol-nerds.atmoboards.com"
 * rather than "spaces on did:plc:abc...". A handle is only ever displayed, so a
 * DID that fails resolution, or whose handle does not resolve back to it, is
 * left out rather than failing the request.
 */
export async function resolveSpaceHandles(
  this: AtprotoIdentityResolver,
  permissions: Iterable<SpacePermission>,
): Promise<Map<AtprotoDid, NormalizedHandle>> {
  const dids = Array.from(permissions, (p) => p.authority).filter(isAtprotoDid)

  const identities = await this.resolveFromDids(dids, {
    onError: (_did, _err) => {
      // @NOTE Let the UI handle unresolved DIDs.
    },
  })

  const handles = new Map<AtprotoDid, NormalizedHandle>()
  for (const [did, { handle }] of identities) {
    if (handle !== HANDLE_INVALID) handles.set(did, handle)
  }
  return handles
}
