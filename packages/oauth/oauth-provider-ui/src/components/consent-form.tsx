import { Trans, useLingui } from '@lingui/react/macro'
import { type ReactNode, useMemo, useState } from 'react'
import type { AuthorizationTerms } from '@atproto/oauth-provider-api'
import { AccountPermission, listSpacePermissions } from '@atproto/oauth-scopes'
import type { OAuthClientMetadata } from '@atproto/oauth-types'
import { ClientAvatar } from '#/components/identity/client-avatar.tsx'
import { ClientName } from '#/components/identity/client-name.tsx'
import { LinkAnchor } from '#/components/utils/link-anchor.tsx'
import { useAsyncAction } from '#/hooks/use-async-action.ts'
import type {
  PermissionSets,
  SpaceHandles,
  Spaces,
} from '#/hydration-data.d.ts'
import {
  buildSpaceAccessRows,
  highestSpaceAccessLevel,
} from '#/lib/space-access.ts'
import { CheckboxField } from './forms/fields/checkbox-field.tsx'
import { ActionButton, FormShell } from './forms/form-shell.tsx'
import { DescriptionCard } from './utils/description-card.tsx'
import { ScopeDescription } from './utils/scope-description.tsx'

export type ConsentFormProps = {
  clientId: string
  clientMetadata: OAuthClientMetadata
  clientTrusted: boolean
  clientFirstParty: boolean
  permissionSets: PermissionSets
  spaces: Spaces
  spaceHandles: SpaceHandles
  userDid: string

  scope?: string

  /**
   * The terms the user must agree to before authorizing, each with its own
   * checkbox. `undefined` while they are being loaded.
   */
  terms?: readonly AuthorizationTerms[]

  onConsent: (data: ConsentData) => void | PromiseLike<void>
  consentLabel?: ReactNode

  onReject: () => void
  rejectLabel?: ReactNode

  onBack?: () => void
  backLabel?: ReactNode
}

export type ConsentData = {
  scope?: string
  /** The ids of the terms the user agreed to */
  acceptedTerms?: string[]
}

const termsFieldName = (index: number) => `terms-${index}`

function isTransitionScope(scope: string): scope is `transition:${string}` {
  return scope.startsWith('transition:')
}

function isAccountEmailScope(scope: string): boolean {
  const parsed = AccountPermission.fromString(scope)
  if (!parsed) return false
  return parsed.matches({ attr: 'email', action: 'read' })
}

function stripAccountEmailScope(scope?: string): string | undefined {
  return scope
    ?.split(' ')
    .filter((s) => !isAccountEmailScope(s))
    .join(' ')
}

export function ConsentForm({
  clientId,
  clientMetadata,
  clientTrusted,
  clientFirstParty,
  permissionSets,
  spaces,
  spaceHandles,
  userDid,

  scope,

  terms,

  onConsent,
  onReject,
  onBack,
}: ConsentFormProps) {
  const { t } = useLingui()
  const action = useAsyncAction(onReject)

  // Require the granular scope system to be able to unset the `account:email`
  // scope.
  const canUnsetEmail = !scope?.split(' ').some(isTransitionScope)

  const [allowEmail, setAllowEmail] = useState(true)

  // Access to every space on the network turns the submit button destructive,
  // on top of the warning <ScopeDescription /> renders.
  const universalSpaceAccess = useMemo(() => {
    if (!scope) return false
    const rows = buildSpaceAccessRows(listSpacePermissions(scope))
    return highestSpaceAccessLevel(rows) === 'universal'
  }, [scope])

  // Authorizing stays disabled until the terms are loaded and every one of
  // them is ticked.
  const [termsTicked, setTermsTicked] = useState(false)
  const termsAccepted = terms != null && (terms.length === 0 || termsTicked)

  return (
    <FormShell
      onBack={onBack}
      onValues={(values) => {
        // Clear a previous rejection error as soon as the user changes anything.
        action.reset()
        setTermsTicked(
          terms?.every((_, i) => values[termsFieldName(i)] != null) ?? false,
        )
      }}
      loading={action.loading}
      submittable={termsAccepted}
      submitLabel={<Trans context="OAuthConsent">Authorize</Trans>}
      submitVariant={universalSpaceAccess ? 'destructive' : 'default'}
      handler={(values) => {
        return onConsent({
          scope:
            canUnsetEmail && !allowEmail
              ? stripAccountEmailScope(scope)
              : scope,
          acceptedTerms: terms
            ?.filter((_, i) => values[termsFieldName(i)] != null)
            .map((t) => t.id),
        })
      }}
      actions={
        <ActionButton
          type="button"
          variant="secondary"
          disabled={action.loading}
          onClick={(event) => {
            event.preventDefault()
            void action.run()
          }}
        >
          <Trans context="OAuthConsent">Deny access</Trans>
        </ActionButton>
      }
    >
      <DescriptionCard
        image={
          <ClientAvatar
            clientId={clientId}
            clientMetadata={clientMetadata}
            clientTrusted={clientTrusted}
          />
        }
        title={
          <ClientName
            clientId={clientId}
            clientMetadata={clientMetadata}
            clientTrusted={clientTrusted}
          />
        }
        description={
          !scope || scope === 'atproto' ? (
            <Trans>wants to uniquely identify you through your account</Trans>
          ) : (
            <Trans>wants to access your account</Trans>
          )
        }
        hint={t`Technical details`}
      >
        <p>
          <Trans>This application identifies itself as:</Trans>
        </p>
        <pre className="bg-muted mt-2 overflow-x-auto rounded border p-2 text-sm break-all whitespace-pre-wrap">
          {clientId}
        </pre>
        {scope ? (
          <>
            <p className="mt-4">
              <Trans>
                This application is requesting the following permissions
                (scopes) to access your account:
              </Trans>
            </p>
            <pre className="bg-muted mt-2 overflow-x-auto rounded border p-2 text-sm break-all whitespace-pre-wrap">
              {scope}
            </pre>
          </>
        ) : null}
      </DescriptionCard>

      <ScopeDescription
        consent
        scope={scope}
        permissionSets={permissionSets}
        spaces={spaces}
        spaceHandles={spaceHandles}
        userDid={userDid}
        clientTrusted={clientTrusted}
        clientFirstParty={clientFirstParty}
        allowEmail={canUnsetEmail ? allowEmail : true}
        onAllowEmail={
          canUnsetEmail ? (next: boolean) => setAllowEmail(next) : undefined
        }
      />

      {/* @NOTE A click on a link opens the document without toggling the
        box. */}
      {terms?.map((t, i) => (
        <CheckboxField
          key={t.id}
          name={termsFieldName(i)}
          label={<TermsLabel terms={t} />}
        />
      ))}

      {/* @NOTE Kept to one short line: the heading and the button already say
        what authorizing does, so this exists to carry the two links. Each
        link is styled only when the client published a URL for it. */}
      <p className="text-muted-foreground text-sm leading-snug">
        <Trans>
          Subject to the app's{' '}
          <a
            role="link"
            href={clientMetadata.tos_uri}
            rel="nofollow noopener"
            target="_blank"
            className={
              clientMetadata.tos_uri ? 'text-foreground underline' : undefined
            }
          >
            <Trans>terms of service</Trans>
          </a>{' '}
          and{' '}
          <a
            role="link"
            href={clientMetadata.policy_uri}
            rel="nofollow noopener"
            target="_blank"
            className={
              clientMetadata.policy_uri
                ? 'text-foreground underline'
                : undefined
            }
          >
            <Trans>privacy policy</Trans>
          </a>
          .
        </Trans>
      </p>
    </FormShell>
  )
}

/** "I agree to the A, B and C", each document linked. */
function TermsLabel({ terms }: { terms: AuthorizationTerms }) {
  const { i18n } = useLingui()

  const links = useMemo(() => {
    const list = new Intl.ListFormat(i18n.locale, { type: 'conjunction' })
    const parts = list.formatToParts(terms.links.map((_, i) => String(i)))
    return (
      <>
        {parts.map((part, i) =>
          part.type === 'element' ? (
            <LinkAnchor
              key={i}
              link={terms.links[Number(part.value)]!}
              className="text-foreground underline"
            />
          ) : (
            part.value
          ),
        )}
      </>
    )
  }, [i18n.locale, terms.links])

  return <Trans>I agree to the {links}</Trans>
}
