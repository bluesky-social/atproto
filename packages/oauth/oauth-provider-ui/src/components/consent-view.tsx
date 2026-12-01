import { msg } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { Account, AuthorizationTerms } from '@atproto/oauth-provider-api'
import type { OAuthClientMetadata } from '@atproto/oauth-types'
import { AccountIdentifier } from '#/components/identity/account-identifier.tsx'
import { AuthShell } from '#/components/layouts/auth-shell.tsx'
import type {
  PermissionSets,
  SpaceHandles,
  Spaces,
} from '#/hydration-data.d.ts'
import { type ConsentData, ConsentForm } from './consent-form.tsx'

export type ConsentViewProps = {
  clientId: string
  clientMetadata: OAuthClientMetadata
  clientTrusted: boolean
  clientFirstParty: boolean
  permissionSets: PermissionSets
  spaces: Spaces
  spaceHandles: SpaceHandles

  account: Account
  scope?: string
  terms?: readonly AuthorizationTerms[]

  onConsent: (data: ConsentData) => void
  onReject: () => void
  onBack?: () => void
}

export function ConsentView({
  clientId,
  clientMetadata,
  clientTrusted,
  clientFirstParty,
  permissionSets,
  spaces,
  spaceHandles,
  account,
  scope,
  terms,
  onConsent,
  onReject,
  onBack,
}: ConsentViewProps) {
  return (
    <AuthShell
      // @NOTE Two rem wider than the other auth cards: the scope rows carry a
      // description and a trailing control, and at 26rem the terms line wraps.
      className="max-w-[28rem]"
      title={msg({ message: 'Authorize', context: 'OAuthConsent' })}
      subtitle={
        <>
          <Trans>Grant access to your account:</Trans>
          <AccountIdentifier
            account={account}
            className="text-foreground mt-1 block font-medium"
          />
        </>
      }
    >
      <ConsentForm
        clientId={clientId}
        clientMetadata={clientMetadata}
        clientTrusted={clientTrusted}
        clientFirstParty={clientFirstParty}
        permissionSets={permissionSets}
        spaces={spaces}
        spaceHandles={spaceHandles}
        userDid={account.did}
        scope={scope}
        terms={terms}
        onBack={onBack}
        onConsent={onConsent}
        onReject={onReject}
      />
    </AuthShell>
  )
}
