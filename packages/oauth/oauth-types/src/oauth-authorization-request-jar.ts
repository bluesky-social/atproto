import { z } from 'zod'
import { signedJwtSchema } from '@atproto/jwk'

export const oauthAuthorizationRequestJarSchema = z.object({
  /**
   * AuthorizationRequest inside a JWT:
   * - "iat" is required and **MUST** be less than one minute
   * - unsigned ("alg": "none") request objects are not supported
   *
   * @see {@link https://datatracker.ietf.org/doc/html/rfc9101}
   */
  request: signedJwtSchema,
})

export type OAuthAuthorizationRequestJar = z.infer<
  typeof oauthAuthorizationRequestJarSchema
>
