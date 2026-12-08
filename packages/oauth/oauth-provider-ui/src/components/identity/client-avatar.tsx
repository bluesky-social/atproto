import { AppWindowIcon } from 'lucide-react'
import type { OAuthClientMetadata } from '@atproto/oauth-types'
import { Avatar, AvatarFallback, AvatarImage } from '#/components/ui/avatar.tsx'
import { cn } from '#/lib/utils.ts'

export type ClientAvatarProps = {
  clientId: string
  clientMetadata: OAuthClientMetadata
  clientTrusted: boolean
  className?: string
}

export function ClientAvatar({
  clientId,
  clientMetadata,
  clientTrusted,
  className,
}: ClientAvatarProps) {
  // Only ever show a client-supplied logo for clients the provider trusts.
  const src = clientTrusted ? clientMetadata.logo_uri : undefined
  const alt = clientMetadata.client_name || clientId

  return (
    <Avatar className={cn('size-9 rounded-full', className)} aria-hidden>
      <AvatarImage src={src} alt={alt} className="object-contain" />
      {/* @NOTE Neutral, like the disc of every permission row it heads: on the
        consent screen colour means severity, and a filled info disc read as a
        notice. */}
      <AvatarFallback className="text-foreground bg-transparent">
        <AppWindowIcon />
      </AvatarFallback>
    </Avatar>
  )
}
