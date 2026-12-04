import { z } from 'zod'
import {
  type OAuthAuthorizationRequestJar,
  oauthAuthorizationRequestJarSchema,
} from './oauth-authorization-request-jar.js'
import {
  type OAuthAuthorizationRequestParameters,
  oauthAuthorizationRequestParametersSchema,
} from './oauth-authorization-request-parameters.js'
import {
  type OAuthAuthorizationRequestUri,
  oauthAuthorizationRequestUriSchema,
} from './oauth-authorization-request-uri.js'
import { oauthClientIdSchema } from './oauth-client-id.js'

const mutuallyExclusive = z
  .never({ message: '"request" and "request_uri" are mutually exclusive' })
  .optional()

/**
 * An authorization request, as received by the authorization endpoint: either
 * a reference to a pushed authorization request (`request_uri`), or a request
 * passed by value, as a request object (`request`) or as plain parameters.
 *
 * The variant is determined by the parameters present in the input: a
 * `request_uri` always denotes a pushed authorization request (any other
 * authorization request parameter being ignored), a `request` a request object,
 * and queries carrying both are rejected. The variants of the parsed value do
 * not declare each other's parameters, so the `in` operator discriminates them
 * (e.g. `'request_uri' in query`).
 */
export const oauthAuthorizationRequestQuerySchema = z.intersection(
  z.object({
    // REQUIRED. OAuth 2.0 [RFC6749] client_id.
    client_id: oauthClientIdSchema,
  }),
  z.union([
    // @NOTE The transforms remove the excluded parameters (which are either
    // absent or undefined) from the output, and from its type.
    oauthAuthorizationRequestUriSchema
      .extend({ request: mutuallyExclusive })
      .transform(
        ({ request, ...query }): OAuthAuthorizationRequestUri => query,
      ),
    oauthAuthorizationRequestJarSchema
      .extend({ request_uri: mutuallyExclusive })
      .transform(
        ({ request_uri, ...query }): OAuthAuthorizationRequestJar => query,
      ),
    oauthAuthorizationRequestParametersSchema
      .extend({
        request_uri: z.never().optional(),
        request: z.never().optional(),
      })
      .transform(
        ({
          request_uri,
          request,
          ...query
        }): OAuthAuthorizationRequestParameters => query,
      ),
  ]),
)

export type OAuthAuthorizationRequestQuery = z.infer<
  typeof oauthAuthorizationRequestQuerySchema
>
