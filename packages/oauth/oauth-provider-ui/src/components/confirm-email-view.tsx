import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { ConfirmEmailInput } from '@atproto/oauth-provider-api'
import { ErrorNotice } from '#/components/feedback/error-notice.tsx'
import { RateLimitedForm } from '#/components/forms/rate-limited-form.tsx'
import { AuthShell } from '#/components/layouts/auth-shell.tsx'
import { Button } from '#/components/ui/button.tsx'

export type ConfirmEmailViewProps = {
  token?: string
  onConfirm: (input: ConfirmEmailInput) => void | PromiseLike<void>
  onSignIn?: () => void
}

export function ConfirmEmailView({
  token,
  onConfirm,
  onSignIn,
}: ConfirmEmailViewProps) {
  const { t } = useLingui()
  const [confirmed, setConfirmed] = useState(false)

  if (confirmed) {
    return (
      <AuthShell
        title={msg`Email Confirmed`}
        subtitle={
          <Trans>
            Your email address has been confirmed. You can now sign in.
          </Trans>
        }
      >
        {onSignIn && (
          <div className="text-center">
            <Button onClick={onSignIn}>
              <Trans>Sign in</Trans>
            </Button>
          </div>
        )}
      </AuthShell>
    )
  }

  return (
    <AuthShell
      title={t`Confirm your email`}
      subtitle={
        <Trans>
          Click below to confirm your email address. The link in your email
          expires 15 minutes after it was sent.
        </Trans>
      }
    >
      {!token && (
        <p className="text-muted-foreground text-sm">
          <Trans>This link is missing its confirmation token.</Trans>
        </p>
      )}
      {/* The token rides in a hidden input so it flows through the form's
        FormData like every other control — the DOM stays the source of
        truth. RateLimitedForm adds the captcha challenge and retry-after
        countdown the endpoint's rate-limit policy can return. */}
      <RateLimitedForm<{ token: string }>
        handler={async ({ token, hcaptchaToken }) => {
          await onConfirm({ token, hcaptchaToken })
          setConfirmed(true)
        }}
        submitLabel={<Trans>Confirm email</Trans>}
        submittable={token != null}
        renderError={(error) => (
          <ErrorNotice error={error}>
            <Trans>
              This confirmation link may be invalid or expired. Sign in and
              request a new code from your account settings.
            </Trans>
          </ErrorNotice>
        )}
      >
        <input type="hidden" name="token" value={token ?? ''} readOnly />
      </RateLimitedForm>
    </AuthShell>
  )
}
