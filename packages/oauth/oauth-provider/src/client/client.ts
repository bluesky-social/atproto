import {
  type Jwks,
  type JwsAlgorithm,
  JwtVerifyError,
  type SignedJwt,
  verifyJwtWithJwks,
} from '@atproto/jwk'
import { jwkPlatform } from '@atproto/jwk-node'
import {
  CLIENT_ASSERTION_TYPE_JWT_BEARER,
  type OAuthAuthorizationRequestParameters,
  type OAuthClientCredentials,
  type OAuthClientMetadata,
  type OAuthRedirectUri,
} from '@atproto/oauth-types'
import { AuthorizationError } from '../errors/authorization-error.js'
import { InvalidAuthorizationDetailsError } from '../errors/invalid-authorization-details-error.js'
import { InvalidClientError } from '../errors/invalid-client-error.js'
import { InvalidClientMetadataError } from '../errors/invalid-client-metadata-error.js'
import { InvalidRequestError } from '../errors/invalid-request-error.js'
import { InvalidScopeError } from '../errors/invalid-scope-error.js'
import { getVerifyAlgorithms } from '../lib/jws-algorithms.js'
import { compareRedirectUri } from '../lib/util/redirect-uri.js'
import {
  CLIENT_ASSERTION_MAX_AGE,
  JAR_MAX_AGE,
  REFRESH_LIFETIME,
  REFRESH_LIFETIME_EXTENDED,
  SESSION_LIFETIME,
  SESSION_LIFETIME_EXTENDED,
} from '../oauth-constants.js'
import type { ClientAuth } from './client-auth.js'
import type { ClientId } from './client-id.js'
import type { ClientInfo } from './client-info.js'

/**
 * The outcome of {@link Client.authenticate}. Only `clientAuth` is persisted.
 */
export type ClientAuthResult =
  | { clientAuth: Extract<ClientAuth, { method: 'none' }> }
  | {
      clientAuth: Extract<ClientAuth, { method: 'private_key_jwt' }>
      /**
       * The first epoch second at which the client assertion is no longer
       * accepted: how long its "jti" must be remembered.
       */
      acceptableUntil: number
      /**
       * SHA-256 thumbprint of the client assertion key, to compare with a DPoP
       * key's.
       */
      jktSha256: string
    }

export class Client {
  /**
   * @see {@link https://www.iana.org/assignments/oauth-parameters/oauth-parameters.xhtml#token-endpoint-auth-method}
   */
  static readonly AUTH_METHODS_SUPPORTED = ['none', 'private_key_jwt'] as const

  /**
   * @param jwks - The client's JWK Set: the one fetched from its "jwks_uri", or
   * the one inlined in its metadata.
   */
  constructor(
    public readonly id: ClientId,
    public readonly metadata: OAuthClientMetadata,
    public readonly jwks: undefined | Jwks = metadata.jwks,
    public readonly info: ClientInfo,
  ) {}

  get isTrusted(): boolean {
    return this.info.isTrusted
  }

  get isFirstParty(): boolean {
    return this.info.isFirstParty
  }

  get isConfidential(): boolean {
    return this.metadata.token_endpoint_auth_method !== 'none'
  }

  /**
   * Total lifetime of a refresh token for this client. This is the maximum
   * amount of time a refresh token can be valid for, regardless of activity.
   *
   * If a session is not refreshed within this time, the refresh token will be
   * invalidated and the user will need to re-authenticate.
   */
  get refreshLifetime() {
    return this.isConfidential || (this.isFirstParty && this.isTrusted)
      ? REFRESH_LIFETIME_EXTENDED
      : REFRESH_LIFETIME
  }

  /**
   * Total lifetime of a session for this client. This is the maximum amount of
   * time a session can be valid for, regardless of activity.
   */
  get sessionLifetime() {
    return this.isConfidential || (this.isFirstParty && this.isTrusted)
      ? SESSION_LIFETIME_EXTENDED
      : SESSION_LIFETIME
  }

  /**
   * @see {@link https://www.rfc-editor.org/rfc/rfc9101.html#name-request-object-2}
   * @throws {InvalidRequestError} if the request object is invalid
   * @throws {JoseInternalError} if the platform fails (a server error)
   */
  public async decodeRequestObject(jar: SignedJwt, audience: string) {
    const alg = this.metadata.request_object_signing_alg
    if (alg === 'none') {
      throw new InvalidRequestError(
        'Unsigned request objects are not supported',
      )
    }

    // https://www.rfc-editor.org/rfc/rfc9101.html#name-request-object-2
    // > If signed, the Authorization Request Object SHOULD contain the Claims
    // > iss (issuer) and aud (audience) as members with their semantics being
    // > the same as defined in the JWT [RFC7519] specification. The value of
    // > aud should be the value of the authorization server (AS) issuer, as
    // > defined in RFC 8414 [RFC8414].
    return verifyJwtWithJwks(jar, this.jwks ?? { keys: [] }, {
      typ: [null, 'oauth-authz-req+jwt'],
      issuer: this.id,
      audience,
      algorithms: alg
        ? [asVerifyAlgorithm(alg, 'request_object_signing_alg')]
        : // https://openid.net/specs/openid-connect-registration-1_0.html#rfc.section.2
          //
          // > The default, if omitted, is that any algorithm supported by the OP
          // > and the RP MAY be used.
          getVerifyAlgorithms(),
      requiredClaims: ['jti'],
      maxTokenAge: JAR_MAX_AGE / 1e3,
      platform: jwkPlatform,
    }).catch((err) => {
      if (err instanceof JwtVerifyError) {
        throw new InvalidRequestError(
          `Invalid "request" object: ${err.message}`,
          err,
        )
      }
      throw err
    })
  }

  /**
   * @see {@link https://datatracker.ietf.org/doc/html/rfc6749#section-2.3.1}
   * @see {@link https://datatracker.ietf.org/doc/html/rfc7523#section-3}
   * @see {@link https://www.iana.org/assignments/oauth-parameters/oauth-parameters.xhtml#token-endpoint-auth-method}
   * @throws {InvalidClientError} if the client assertion is invalid
   * @throws {JoseInternalError} if the platform fails (a server error)
   */
  public async authenticate(
    input: OAuthClientCredentials,
    checks: {
      authorizationServerIdentifier: string
    },
  ): Promise<ClientAuthResult> {
    const method = this.metadata.token_endpoint_auth_method

    if (method === 'none') {
      return { clientAuth: { method: 'none' } }
    }

    if (method === 'private_key_jwt') {
      if (!('client_assertion' in input)) {
        throw new InvalidRequestError(
          `client authentication method "${method}" required a "client_assertion"`,
        )
      }

      if (input.client_assertion_type === CLIENT_ASSERTION_TYPE_JWT_BEARER) {
        // https://www.rfc-editor.org/rfc/rfc7523.html#section-3

        const alg = this.metadata.token_endpoint_auth_signing_alg
        if (!alg) {
          throw new InvalidClientMetadataError(
            `Missing token_endpoint_auth_signing_alg client metadata`,
          )
        }

        const { protectedHeader, payload, key, acceptableUntil } =
          await verifyJwtWithJwks(
            input.client_assertion,
            this.jwks ?? { keys: [] },
            {
              typ: [null, 'client-authentication+jwt'],

              // > 1. The JWT MUST contain an "iss" (issuer) claim that contains
              // >    a unique identifier for the entity that issued the JWT.
              issuer: this.id,

              // > 2. The JWT MUST contain a "sub" (subject) claim identifying
              // >    the principal that is the subject of the JWT. Two cases
              // >    need to be differentiated: [...] For client
              // >    authentication, the subject MUST be the "client_id" of the
              // >    OAuth client.
              subject: this.id,

              // > 3. The JWT MUST contain an "aud" (audience) claim containing
              // >    a value that identifies the authorization server as an
              // >    intended audience of the JWT.
              //
              // The issuer identifier as the sole value (RFC 10070 §4)
              audience: { sole: checks.authorizationServerIdentifier },

              // Signed with the algorithm the client registered (OIDC
              // Registration §2)
              algorithms: [
                asVerifyAlgorithm(alg, 'token_endpoint_auth_signing_alg'),
              ],

              requireKid: true,

              requiredClaims: [
                // > 7. The JWT MAY contain a "jti" (JWT ID) claim that provides
                // >    a unique identifier for the token. The authorization
                // >    server MAY ensure that JWTs are not replayed by
                // >    maintaining the set of used "jti" values for the length
                // >    of time for which the JWT would be considered valid
                // >    based on the applicable "exp" instant.
                'jti',

                // > 4. The JWT MUST contain an "exp" (expiration time) claim
                // >    that limits the time window during which the JWT can be
                // >    used.
                'exp',
              ],

              // > 6. The JWT MAY contain an "iat" (issued at) claim that
              // >    identifies the time at which the JWT was issued.  Note
              // >    that the authorization server may reject JWTs with an
              // >    "iat" claim value that is unreasonably far in the past.
              maxTokenAge: CLIENT_ASSERTION_MAX_AGE / 1e3,

              platform: jwkPlatform,
            },
          ).catch((err) => {
            if (err instanceof JwtVerifyError) {
              throw new InvalidClientError(
                `Validation of "client_assertion" failed: ${err.message}`,
                err,
              )
            }
            throw err
          })

        // @NOTE Already enforced by "requireKid" (narrows the type)
        const { kid } = protectedHeader
        if (!kid) {
          throw new InvalidClientError(`"kid" required in client_assertion`)
        }

        return {
          clientAuth: {
            method: 'private_key_jwt',
            jti: payload.jti,
            exp: payload.exp,
            jkt: await key.deriveJwkThumbprint('sha512'),
            alg: protectedHeader.alg,
            kid,
          },
          acceptableUntil,
          jktSha256: await key.deriveJwkThumbprint('sha256'),
        }
      }

      throw new InvalidClientError(
        `Unsupported client_assertion_type "${input.client_assertion_type}"`,
      )
    }

    // @ts-expect-error Ensure to keep Client.AUTH_METHODS_SUPPORTED in sync
    // with the implementation of this function.
    if (Client.AUTH_METHODS_SUPPORTED.includes(method)) {
      throw new Error(
        `verifyCredentials() should implement all of ${[
          Client.AUTH_METHODS_SUPPORTED,
        ]}`,
      )
    }

    throw new InvalidClientMetadataError(
      `Unsupported token_endpoint_auth_method "${method}"`,
    )
  }

  /**
   * Validates the request parameters against the client metadata.
   *
   * @throws {InvalidRequestError} if the `client_id` does not match this
   * client, or if the `redirect_uri` is missing or not registered.
   * @throws {AuthorizationError} if any other parameter is invalid. Its
   * `parameters` carry a validated `redirect_uri`.
   */
  public validateRequest(
    parameters: Readonly<OAuthAuthorizationRequestParameters>,
  ): Readonly<OAuthAuthorizationRequestParameters> {
    // https://datatracker.ietf.org/doc/html/rfc6749#section-4.1.2.1
    //
    // > If the request fails due to a missing, invalid, or mismatching
    // > redirection URI, or if the client identifier is missing or invalid, the
    // > authorization server SHOULD inform the resource owner of the error and
    // > MUST NOT automatically redirect the user-agent to the invalid
    // > redirection URI.
    //
    // @NOTE These are validated first, and reported through errors that are
    // not AuthorizationErrors (which would redirect the user to the
    // redirect_uri).

    if (parameters.client_id !== this.id) {
      throw new InvalidRequestError(
        'The "client_id" parameter field does not match the value used to authenticate the client',
      )
    }

    const { redirect_uri } = parameters
    if (redirect_uri) {
      if (
        !this.metadata.redirect_uris.some((uri) =>
          compareRedirectUri(uri, redirect_uri),
        )
      ) {
        throw new InvalidRequestError(`Invalid redirect_uri ${redirect_uri}`)
      }
    } else {
      const { defaultRedirectUri } = this
      if (defaultRedirectUri) {
        parameters = { ...parameters, redirect_uri: defaultRedirectUri }
      } else {
        // https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-10#authorization-request
        //
        // > "redirect_uri": OPTIONAL if only one redirect URI is registered for
        // > this client. REQUIRED if multiple redirect URIs are registered for this
        // > client.
        throw new InvalidRequestError('redirect_uri is required')
      }
    }

    if (parameters.scope !== undefined) {
      // Any scope requested by the client must be registered in the client
      // metadata.
      const declaredScopes = this.metadata.scope?.split(' ')

      if (!declaredScopes) {
        throw new InvalidScopeError(
          parameters,
          'Client has no declared scopes in its metadata',
        )
      }

      for (const scope of parameters.scope.split(' ')) {
        if (!declaredScopes.includes(scope)) {
          throw new InvalidScopeError(
            parameters,
            `Scope "${scope}" is not declared in the client metadata`,
          )
        }
      }
    }

    if (!this.metadata.response_types.includes(parameters.response_type)) {
      throw new AuthorizationError(
        parameters,
        `Invalid response_type "${parameters.response_type}" requested by the client`,
      )
    }

    if (parameters.response_type.includes('code')) {
      if (!this.metadata.grant_types.includes('authorization_code')) {
        throw new AuthorizationError(
          parameters,
          `This client is not allowed to use the "authorization_code" grant type`,
        )
      }
    }

    if (parameters.authorization_details) {
      const { authorization_details_types } = this.metadata
      if (!authorization_details_types) {
        throw new InvalidAuthorizationDetailsError(
          parameters,
          'Client Metadata does not declare any "authorization_details"',
        )
      }

      for (const detail of parameters.authorization_details) {
        if (!authorization_details_types?.includes(detail.type)) {
          throw new InvalidAuthorizationDetailsError(
            parameters,
            `Client Metadata does not declare any "authorization_details" of type "${detail.type}"`,
          )
        }
      }
    }

    return parameters
  }

  get defaultRedirectUri(): OAuthRedirectUri | undefined {
    const { redirect_uris } = this.metadata
    return redirect_uris.length === 1 ? redirect_uris[0] : undefined
  }
}

/**
 * @throws {InvalidClientMetadataError} if the client registered an algorithm
 * this server does not verify (e.g. metadata cached before this check)
 */
function asVerifyAlgorithm(alg: string, name: string): JwsAlgorithm {
  const algorithm = getVerifyAlgorithms().find((a) => a === alg)
  if (algorithm) return algorithm

  throw new InvalidClientMetadataError(`Unsupported "${name}" (${alg})`)
}
