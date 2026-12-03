import { createFileRoute, useRouter } from '@tanstack/react-router'
import { ConfirmEmailView } from '#/components/confirm-email-view.tsx'
import { ErrorView } from '#/components/error-view.tsx'
import { useSessionContext } from '#/contexts/session.tsx'

export const Route = createFileRoute('/account/confirm-email')({
  // The confirmation token arrives in the email's link. It is the only input
  // the page needs: the endpoint resolves the account from the token itself,
  // so no sign-in is required to redeem it.
  validateSearch: (search: { token?: unknown }): { token?: string } =>
    typeof search.token === 'string' ? { token: search.token } : {},
  component: ConfirmEmailPage,
  errorComponent: ErrorView,
})

function ConfirmEmailPage() {
  const { api } = useSessionContext()
  const { token } = Route.useSearch()

  const router = useRouter()

  return (
    <ConfirmEmailView
      token={token}
      onConfirm={async (input) => api.confirmEmail(input)}
      onSignIn={() =>
        router.navigate({ to: '/account/sign-in', replace: true })
      }
    />
  )
}
