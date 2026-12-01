import type {
  AtIdentifierString,
  DidString,
  HandleString,
  ISODatetimeString,
} from '@atproto/syntax'

export type EmailString = `${string}@${string}`
export type IdentifierString = `${string}@${string}` | AtIdentifierString

export type { DidString }

export type Account = {
  did: DidString
  pds: DidString
  deactivated: boolean
  locale?: string
  email?: EmailString
  emailVerified?: boolean
  emailAuthFactor?: boolean
  name?: string
  handle?: HandleString
  picture?: string
}

/**
 * Represents an account that is currently signed-in to the Authorization
 * Server. If the session was created too long ago, the user may be required to
 * re-authenticate ({@link Session.loginRequired}).
 */
export type Session = {
  account: Account
  info?: never // Prevent relying on this in the frontend

  loginRequired: boolean
}

export type MultiLangString = Record<string, string | undefined>

export type LinkDefinition = {
  title: string | MultiLangString
  href: string
  rel?: string
}

/**
 * Terms (e.g. a terms of service and a privacy policy) the service asks the
 * user to agree to before authorizing a client, on top of its own terms.
 */
export type AuthorizationTerms = {
  /**
   * Identifies these terms when the user accepts them. Use a new identifier
   * for a new version of the terms.
   */
  id: string
  /** The documents the user agrees to. */
  links: LinkDefinition[]
}

export type DeviceMetadata = {
  userAgent: string | null
  ipAddress: string
  lastSeenAt: ISODatetimeString
}
