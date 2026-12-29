import { z } from 'zod'
import type { AuthorizationTerms as AuthorizationTermsData } from '@atproto/oauth-provider-api'
import { linksSchema } from '../customization/links.js'

/**
 * Terms (e.g. a terms of service and a privacy policy) the user must agree to
 * before authorizing a client, as listed by the `getAuthorizationTerms` hook.
 */
export const authorizationTermsSchema = z.object({
  /**
   * Identifies these terms when the user accepts them. Use a new identifier
   * for a new version of the terms.
   */
  id: z.string().min(1),
  /** The documents the user agrees to. */
  links: z.array(linksSchema).min(1),
}) satisfies z.ZodType<AuthorizationTermsData>

export type AuthorizationTermsInput = z.input<typeof authorizationTermsSchema>
export type AuthorizationTerms = z.infer<typeof authorizationTermsSchema>
