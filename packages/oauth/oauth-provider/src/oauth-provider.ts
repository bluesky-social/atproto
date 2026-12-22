import { createHash } from 'node:crypto'
import type { Redis, RedisOptions } from 'ioredis'
import type { Jwks } from '@atproto/jwk'
import { LexResolver } from '@atproto/lex-resolver'
import type { Account } from '@atproto/oauth-provider-api'
import { createOAuthResolver } from '@atproto/oauth-resolver'
import { listSpacePermissions } from '@atproto/oauth-scopes'
import {
  CLIENT_ASSERTION_TYPE_JWT_BEARER,
  type OAuthAccessToken,
  type OAuthAuthorizationCodeGrantTokenRequest,
  type OAuthAuthorizationRequestJar,
  type OAuthAuthorizationRequestPar,
  type OAuthAuthorizationRequestParameters,
  type OAuthAuthorizationRequestQuery,
  type OAuthAuthorizationServerMetadata,
  type OAuthClientCredentials,
  type OAuthClientMetadata,
  type OAuthParResponse,
  type OAuthRefreshTokenGrantTokenRequest,
  type OAuthTokenIdentification,
  type OAuthTokenRequest,
  type OAuthTokenResponse,
  type OAuthTokenType,
  atprotoLoopbackClientMetadata,
  oauthAuthorizationRequestParametersSchema,
} from '@atproto/oauth-types'
import {
  type CreateDidResolverOptions,
  createDidResolver,
} from '@atproto-labs/did-resolver'
import {
  type GetSafeFetchOptions,
  createSafeFetch,
  getSafeFetch,
} from '@atproto-labs/fetch-node'
import {
  type CreateHandleResolverNodeOptions,
  type HandleResolver,
  createHandleResolverNode,
} from '@atproto-labs/handle-resolver-node'
import { AtprotoIdentityResolver } from '@atproto-labs/identity-resolver'
import type { SimpleStore } from '@atproto-labs/simple-store'
import { SimpleStoreMemory } from '@atproto-labs/simple-store-memory'
import { AccessTokenMode } from './access-token/access-token-mode.js'
import { AccountManager } from './account/account-manager.js'
import {
  type AccountStore,
  type AuthorizedClientData,
  type DeviceAccount,
  asAccountStore,
} from './account/account-store.js'
import { resolveLoginHint } from './account/login-hint.js'
import type { ClientAuth, ClientAuthLegacy } from './client/client-auth.js'
import type { ClientId } from './client/client-id.js'
import {
  ClientManager,
  type LoopbackMetadataGetter,
} from './client/client-manager.js'
import { type ClientStore, ifClientStore } from './client/client-store.js'
import type { Client } from './client/client.js'
import type { Branding, BrandingConfig } from './customization/branding.js'
import {
  type Customization,
  type CustomizationConfig,
  customizationSchema,
} from './customization/customization.js'
import type { DeviceId } from './device/device-id.js'
import {
  type DeviceInfo,
  DeviceManager,
  type DeviceManagerOptions,
} from './device/device-manager.js'
import { type DeviceStore, asDeviceStore } from './device/device-store.js'
import { AccountSelectionRequiredError } from './errors/account-selection-required-error.js'
import { AuthorizationError } from './errors/authorization-error.js'
import { ConsentRequiredError } from './errors/consent-required-error.js'
import { InvalidDpopKeyBindingError } from './errors/invalid-dpop-key-binding-error.js'
import { InvalidDpopProofError } from './errors/invalid-dpop-proof-error.js'
import { InvalidGrantError } from './errors/invalid-grant-error.js'
import { InvalidRequestError } from './errors/invalid-request-error.js'
import { LoginRequiredError } from './errors/login-required-error.js'
import { HCaptchaManager } from './hcaptcha/hcaptcha-manager.js'
import { resolveSpaceHandles } from './identity/space-handles.js'
import { LexiconManager } from './lexicon/lexicon-manager.js'
import { type LexiconStore, asLexiconStore } from './lexicon/lexicon-store.js'
import type { HcaptchaConfig } from './lib/hcaptcha.js'
import type { RequestMetadata } from './lib/http/request.js'
import { dateToRelativeSeconds } from './lib/util/date.js'
import { formatError } from './lib/util/error.js'
import type { MultiLangString } from './lib/util/locale.js'
import { isOlderThan } from './lib/util/time.js'
import {
  type CustomMetadata,
  buildMetadata,
} from './metadata/build-metadata.js'
import { AUTHENTICATION_MAX_AGE, TOKEN_MAX_AGE } from './oauth-constants.js'
import type { OAuthHooks } from './oauth-hooks.js'
import {
  type DpopProof,
  OAuthVerifier,
  type OAuthVerifierOptions,
  type VerifyTokenPayloadOptions,
} from './oauth-verifier.js'
import { RateLimitManager } from './rate-limit/rate-limit-manager.js'
import {
  DEFAULT_RATE_LIMIT_POLICIES,
  type RateLimitAuthorizationContext,
  type RateLimitClientContext,
  type RateLimitContext,
  type RateLimitDeviceContext,
  type RateLimitKeyGetter,
  type RateLimitPolicies,
  type RateLimitPolicy,
  type RateLimitPolicyContexts,
  type RateLimitPolicyName,
  type RateLimitRule,
  type RateLimitsOptions,
  authenticatedClientKey,
  clientIpKey,
  identifierIpKey,
  identifierKey,
  ipKey,
  publicClientIpKey,
} from './rate-limit/rate-limit-policies.js'
import type {
  RateLimiter,
  RateLimiterFactory,
  RateLimiterOptions,
} from './rate-limit/rate-limiter.js'
import { type ReplayStore, ifReplayStore } from './replay/replay-store.js'
import { codeSchema } from './request/code.js'
import { RequestManager } from './request/request-manager.js'
import { type RequestStore, asRequestStore } from './request/request-store.js'
import { type RequestUri, parseRequestUri } from './request/request-uri.js'
import type { AuthorizationRedirectParameters } from './result/authorization-redirect-parameters.js'
import type { AuthorizationResultAuthorize } from './result/authorization-result-authorize.js'
import type { AuthorizationResultRedirect } from './result/authorization-result-redirect.js'
import type { ErrorHandler } from './router/error-handler.js'
import type { AccessTokenPayload } from './signer/access-token-payload.js'
import { refreshTokenSchema } from './token/refresh-token.js'
import type { TokenData } from './token/token-data.js'
import { TokenManager } from './token/token-manager.js'
import { type TokenStore, asTokenStore } from './token/token-store.js'
import {
  type AuthorizationTerms,
  authorizationTermsSchema,
} from './types/authorization-terms.js'
import { isPARResponseError } from './types/par-response-error.js'

// Re-export dependencies that are part of the public API of this package, so
// that consumers don't have to install them separately.
export { createSafeFetch } from '@atproto-labs/fetch-node'
export type * from '@atproto/jwk'
export { Keyset } from '@atproto/jwk'
export type * from '@atproto/jwk-jose'
export { JoseKey } from '@atproto/jwk-jose'
export type * from '@atproto/lex-resolver'
export { LexResolver, LexResolverError } from '@atproto/lex-resolver'

export {
  AccessTokenMode,
  DEFAULT_RATE_LIMIT_POLICIES,
  authenticatedClientKey,
  clientIpKey,
  identifierIpKey,
  identifierKey,
  ipKey,
  publicClientIpKey,
}
export type {
  AccessTokenPayload,
  AuthorizationRedirectParameters,
  AuthorizationResultAuthorize,
  AuthorizationResultRedirect,
  Branding,
  BrandingConfig,
  CustomMetadata,
  Customization,
  CustomizationConfig,
  ErrorHandler,
  HandleResolver,
  HcaptchaConfig,
  LoopbackMetadataGetter,
  MultiLangString,
  OAuthAuthorizationServerMetadata,
  RateLimitAuthorizationContext,
  RateLimitClientContext,
  RateLimitContext,
  RateLimitDeviceContext,
  RateLimitKeyGetter,
  RateLimitPolicies,
  RateLimitPolicy,
  RateLimitPolicyContexts,
  RateLimitPolicyName,
  RateLimitRule,
  RateLimiter,
  RateLimiterFactory,
  RateLimiterOptions,
  RateLimitsOptions,
  VerifyTokenPayloadOptions,
}

export type ClientJwksCache = SimpleStore<string, Jwks>
export type ClientMetadataCache = SimpleStore<string, OAuthClientMetadata>
export type OAuthStore = AccountStore &
  ClientStore &
  DeviceStore &
  LexiconStore &
  ReplayStore &
  RequestStore &
  TokenStore

type OAuthProviderConfig = {
  /**
   * Maximum age a device/account session can be before requiring
   * re-authentication.
   */
  authenticationMaxAge?: number

  /**
   * Maximum age access & id tokens can be before requiring a refresh.
   */
  tokenMaxAge?: number

  /**
   * If set to {@link AccessTokenMode.stateless}, the generated access tokens
   * will contain all the necessary information to validate the token without
   * needing to query the database. This is useful for cases where the Resource
   * Server is on a different host/server than the Authorization Server.
   *
   * When set to {@link AccessTokenMode.light}, the access tokens will contain
   * only the necessary information to validate the token, but the token id
   * will need to be queried from the database to retrieve the full token
   * information (scope, audience, etc.)
   *
   * @see {@link AccessTokenMode}
   * @default {AccessTokenMode.stateless}
   */
  accessTokenMode?: AccessTokenMode

  /**
   * Additional metadata to be included in the discovery document.
   */
  metadata?: CustomMetadata

  /**
   * A Lexicon resolver instance to use for fetching lexicon schemas.
   */
  lexResolver?: LexResolver

  /**
   * A redis instance to use for replay protection. If not provided, replay
   * protection will use memory storage.
   */
  redis?: Redis | RedisOptions | string

  /**
   * This will be used as the default store for all the stores. If a store is
   * not provided, this store will be used instead. If the `store` does not
   * implement a specific store, a runtime error will be thrown. Make sure that
   * this store implements all the interfaces not provided in the other
   * `<name>Store` options.
   */
  store?: Partial<OAuthStore>

  accountStore?: AccountStore
  clientStore?: ClientStore
  deviceStore?: DeviceStore
  lexiconStore?: LexiconStore
  replayStore?: ReplayStore
  requestStore?: RequestStore
  tokenStore?: TokenStore

  /**
   * In order to speed up the client fetching process, you can provide a cache
   * to store HTTP responses.
   *
   * @note the cached entries should automatically expire after a certain time (typically 10 minutes)
   */
  clientJwksCache?: ClientJwksCache

  /**
   * In order to speed up the client fetching process, you can provide a cache
   * to store HTTP responses.
   *
   * @note the cached entries should automatically expire after a certain time (typically 10 minutes)
   */
  clientMetadataCache?: ClientMetadataCache

  /**
   * In order to enable loopback clients, you can provide a function that
   * returns the client metadata for a given loopback URL. This is useful for
   * development and testing purposes. This function is not called for internet
   * clients.
   *
   * @default is as specified by ATPROTO
   */
  loopbackMetadata?: null | false | LoopbackMetadataGetter

  /**
   * Enables rate limiting of the OAuth and account routes that create
   * authorization requests, check credentials, or send emails. The host
   * provides the storage backend through {@link RateLimitsOptions.factory}.
   *
   * When not provided, no rate limiting is performed. The default rules that
   * have no points, which need no storage, still apply: sign-ups always require
   * a captcha (when hCaptcha is configured).
   */
  rateLimits?: RateLimitsOptions
}

export type OAuthProviderOptions = OAuthProviderConfig &
  OAuthVerifierOptions &
  OAuthHooks &
  CreateDidResolverOptions &
  CreateHandleResolverNodeOptions &
  DeviceManagerOptions &
  GetSafeFetchOptions &
  CustomizationConfig

export class OAuthProvider extends OAuthVerifier implements AsyncDisposable {
  protected readonly accessTokenMode: AccessTokenMode
  protected readonly hooks: OAuthHooks

  public readonly metadata: OAuthAuthorizationServerMetadata
  public readonly customization: Customization

  public readonly authenticationMaxAge: number

  public readonly identityResolver: AtprotoIdentityResolver

  public readonly hcaptchaManager: HCaptchaManager
  public readonly rateLimitManager: RateLimitManager
  public readonly accountManager: AccountManager
  public readonly deviceManager: DeviceManager
  public readonly clientManager: ClientManager
  public readonly lexiconManager: LexiconManager
  public readonly requestManager: RequestManager
  public readonly tokenManager: TokenManager

  // @TODO Replace with AsyncDisposableStack when Node 24 is the minimum
  readonly #destroyers: (() => Promise<void>)[] = []

  public constructor({
    // OAuthProviderConfig
    plcDirectoryUrl,
    authenticationMaxAge = AUTHENTICATION_MAX_AGE,
    tokenMaxAge = TOKEN_MAX_AGE,
    accessTokenMode = AccessTokenMode.stateless,

    metadata,
    loopbackMetadata = atprotoLoopbackClientMetadata,
    rateLimits,

    lexResolver = undefined,

    // compound store implementation
    store,

    // Required stores
    accountStore = asAccountStore(store),
    deviceStore = asDeviceStore(store),
    lexiconStore = asLexiconStore(store),
    tokenStore = asTokenStore(store),
    requestStore = asRequestStore(store),

    // Optional stores
    clientStore = ifClientStore(store),
    replayStore = ifReplayStore(store),

    clientJwksCache = new SimpleStoreMemory({
      maxSize: 50_000_000,
      ttl: 600e3,
    }),
    clientMetadataCache = new SimpleStoreMemory({
      maxSize: 50_000_000,
      ttl: 600e3,
    }),

    // OAuthHooks &
    // CreateDidResolverOptions &
    // CreateHandleResolverNodeOptions &
    // OAuthVerifierOptions &
    // DeviceManagerOptions &
    // GetSafeFetchOptions &
    // Customization
    ...rest
  }: OAuthProviderOptions) {
    super({ replayStore, ...rest })

    const fetch = rest.fetch ?? globalThis.fetch
    // Only `fetch`: the provider's other options (e.g. `allowHttp`, meant for
    // OAuth servers and DID documents) must not relax its safe fetch.
    const safeFetchLocal = rest.safeFetch
      ? undefined
      : createSafeFetch({ fetch })
    if (safeFetchLocal) this.#destroyers.push(() => safeFetchLocal.destroy())

    const safeFetch = safeFetchLocal ?? getSafeFetch(rest)

    // @NOTE: hooks don't really need a type parser, as all zod can actually
    // check at runtime is the fact that the values are functions. The only way
    // we would benefit from zod here would be to wrap the functions with a
    // validator for the provided function's return types, which we don't
    // really need if types are respected.
    this.hooks = rest

    this.accessTokenMode = accessTokenMode
    this.authenticationMaxAge = authenticationMaxAge
    this.metadata = buildMetadata(this.issuer, metadata)
    this.customization = customizationSchema.parse(rest)

    this.deviceManager = new DeviceManager(deviceStore, {
      ...rest,
      cookie: {
        ...rest.cookie,
        // "secure" defaults to "true" in DeviceManager. For the oauth routes to
        // work from localhost on Safari, we need to explicitly set secure to
        // false for localhost usage. This is not really an issue with Chrome
        // and Firefox, but Safari enforces it strictly.
        secure: !this.issuer.startsWith('http:'),
      },
    })
    this.hcaptchaManager = new HCaptchaManager(
      this.issuer,
      this.hooks,
      this.customization.hcaptcha,
    )
    this.rateLimitManager = new RateLimitManager(
      this.hcaptchaManager,
      rateLimits,
    )

    // Shared by the OAuth resolver (account identities) and the identity
    // manager (space authorities), so that both use the same caches.
    const allowHttp = rest.allowHttp ?? false
    const didResolver = createDidResolver({
      didResolver: rest.didResolver,
      didCache: rest.didCache,
      onDidCacheError: rest.onDidCacheError,
      plcDirectoryUrl,
      fetch,
      safeFetch,
      allowHttp,
    })
    const handleResolver = createHandleResolverNode({
      ...rest,
      fetch,
      safeFetch,
    })

    // Only releases what `createHandleResolverNode()` created: a
    // `handleResolver` given as an option belongs to the caller
    this.#destroyers.push(async () => handleResolver[Symbol.asyncDispose]())

    const identityResolver = new AtprotoIdentityResolver(
      didResolver,
      handleResolver,
    )

    this.identityResolver = identityResolver
    this.accountManager = new AccountManager(
      this.issuer,
      accountStore,
      this.hooks,
      createOAuthResolver({
        identityResolver,
        fetch,
        safeFetch,
        allowHttp,
      }),
      this.customization,
    )
    this.clientManager = new ClientManager(
      this.metadata,
      this.hooks,
      clientStore || null,
      loopbackMetadata || null,
      safeFetch,
      clientJwksCache,
      clientMetadataCache,
    )
    this.lexiconManager = new LexiconManager(
      lexiconStore,
      lexResolver ??
        new LexResolver({
          fetch,
          safeFetch,
          plcDirectoryUrl,
          // We let LexResolver create it's own DidResolver instance, so that it can
          // have a separate cache. This prevents identity DIDs (accounts, space
          // authorities) from causing lex resolver caches to expire, and vice-versa.
          didResolver: undefined,
          didCache: undefined, // Memory cache
        }),
    )
    this.requestManager = new RequestManager(
      requestStore,
      this.lexiconManager,
      this.metadata,
      this.hooks,
    )
    this.tokenManager = new TokenManager(
      tokenStore,
      this.lexiconManager,
      this.signer,
      this.hooks,
      this.accessTokenMode,
      tokenMaxAge,
    )
  }

  /**
   * Releases the resources the provider created (its safe fetch, when given
   * none).
   */
  async destroy(): Promise<void> {
    const errors: unknown[] = []
    while (this.#destroyers.length) {
      try {
        await this.#destroyers.pop()!()
      } catch (err) {
        errors.push(err)
      }
    }
    if (errors.length) {
      throw new AggregateError(errors, 'Failed to destroy some resources')
    }
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.destroy()
  }

  get jwks() {
    return this.keyset.publicJwks
  }

  /**
   * @returns true if the user's consent is required for the requested scopes
   */
  public checkConsentRequired(
    parameters: OAuthAuthorizationRequestParameters,
    clientData?: AuthorizedClientData,
  ) {
    // Client was never authorized before
    if (!clientData) return true

    // Client explicitly asked for consent
    if (parameters.prompt === 'consent') return true

    // No scope requested, and client is known by user, no consent required
    const requestedScopes = parameters.scope?.split(' ')
    if (requestedScopes == null) return false

    // Ensure that all requested scopes were previously authorized by the user
    const { authorizedScopes } = clientData
    return !requestedScopes.every((scope) => authorizedScopes.includes(scope))
  }

  /**
   * The terms `account` must agree to before authorizing this request, as
   * listed by the {@link OAuthHooks.getAuthorizationTerms} hook. Without that
   * hook, there are none.
   */
  public async getAuthorizationTerms(
    client: Client,
    account: Account,
    parameters: Readonly<OAuthAuthorizationRequestParameters>,
  ): Promise<AuthorizationTerms[]> {
    const { getAuthorizationTerms } = this.hooks
    if (!getAuthorizationTerms) return []

    const permissionSets = await this.lexiconManager.getPermissionSetsFromScope(
      parameters.scope,
    )
    const terms = await getAuthorizationTerms.call(null, {
      client,
      account,
      parameters,
      permissionSets,
    })
    return authorizationTermsSchema.array().parse(terms ?? [])
  }

  public checkLoginRequired(deviceAccount: DeviceAccount) {
    return isOlderThan(deviceAccount.updatedAt, this.authenticationMaxAge)
  }

  protected async authenticateClient(
    clientCredentials: OAuthClientCredentials,
    dpopProof: null | DpopProof,
    options?: {
      allowMissingDpopProof?: boolean
    },
  ): Promise<{
    client: Client
    clientAuth: ClientAuth
  }> {
    const client = await this.clientManager.getClient(
      clientCredentials.client_id,
    )

    if (
      client.metadata.dpop_bound_access_tokens &&
      !dpopProof &&
      !options?.allowMissingDpopProof
    ) {
      throw new InvalidDpopProofError('DPoP proof required')
    }

    if (dpopProof && !client.metadata.dpop_bound_access_tokens) {
      throw new InvalidDpopProofError('DPoP proof not allowed for this client')
    }

    const clientAuth = await client.authenticate(clientCredentials, {
      authorizationServerIdentifier: this.issuer,
    })

    if (clientAuth.method === 'private_key_jwt') {
      // Clients MUST NOT use their client assertion key to sign DPoP proofs
      if (dpopProof && clientAuth.jkt === dpopProof.jkt) {
        throw new InvalidRequestError(
          'The DPoP proof must be signed with a different key than the client assertion',
        )
      }

      // https://www.rfc-editor.org/rfc/rfc7523.html#section-3
      // > 7.  [...] The authorization server MAY ensure that JWTs are not
      // >     replayed by maintaining the set of used "jti" values for the
      // >     length of time for which the JWT would be considered valid based
      // >     on the applicable "exp" instant.

      const unique = await this.replayManager.uniqueAuth(
        clientAuth.jti,
        client.id,
        clientAuth.exp,
      )
      if (!unique) {
        throw new InvalidGrantError(`${clientAuth.method} jti reused`)
      }
    }

    return { client, clientAuth }
  }

  async decodeJAR(
    client: Client,
    input: OAuthAuthorizationRequestJar,
  ): Promise<OAuthAuthorizationRequestParameters> {
    const { payload } = await client.decodeRequestObject(
      input.request,
      this.issuer,
    )

    const { jti } = payload
    if (!jti) {
      throw new InvalidRequestError(
        'Request object payload must contain a "jti" claim',
      )
    }
    if (!(await this.replayManager.uniqueJar(jti, client.id))) {
      throw new InvalidRequestError('Request object was replayed')
    }

    const parameters = await oauthAuthorizationRequestParametersSchema
      .parseAsync(payload)
      .catch((err) => {
        const msg = formatError(err, 'Invalid parameters in JAR')
        throw new InvalidRequestError(msg, err)
      })

    return parameters
  }

  /**
   * @see {@link https://datatracker.ietf.org/doc/html/rfc9126}
   */
  public async pushedAuthorizationRequest(
    credentials: OAuthClientCredentials,
    authorizationRequest: OAuthAuthorizationRequestPar,
    dpopProof: null | DpopProof,
    deviceMetadata: RequestMetadata,
  ): Promise<OAuthParResponse> {
    try {
      const { client, clientAuth } = await this.authenticateClient(
        credentials,
        dpopProof,
        // Allow missing DPoP header for PAR requests as rfc9449 allows it
        // (though the dpop_jkt parameter must be present in that case, see
        // check bellow).
        { allowMissingDpopProof: true },
      )

      await this.rateLimitManager.consume('pushed-authorization-request', {
        kind: 'client',
        deviceMetadata,
        client,
        clientAuth,
      })

      const parameters =
        'request' in authorizationRequest // Handle JAR
          ? await this.decodeJAR(client, authorizationRequest)
          : authorizationRequest

      if (!parameters.dpop_jkt) {
        if (client.metadata.dpop_bound_access_tokens) {
          if (dpopProof) parameters.dpop_jkt = dpopProof.jkt
          else {
            // @NOTE When both PAR and DPoP are used, either the DPoP header, or
            // the dpop_jkt parameter must be present. We do not enforce this
            // for legacy reasons.
            // https://datatracker.ietf.org/doc/html/rfc9449#section-10.1
          }
        }
      } else {
        if (!client.metadata.dpop_bound_access_tokens) {
          throw new InvalidRequestError(
            'DPoP bound access tokens are not enabled for this client',
          )
        }

        // Proof is optional if the dpop_jkt is provided, but if it is provided,
        // it must match the DPoP proof JKT.
        if (dpopProof && dpopProof.jkt !== parameters.dpop_jkt) {
          throw new InvalidDpopKeyBindingError()
        }
      }

      const { requestUri, expiresAt } =
        await this.requestManager.createAuthorizationRequest(
          client,
          clientAuth,
          parameters,
          null,
        )

      return {
        request_uri: requestUri,
        expires_in: dateToRelativeSeconds(expiresAt),
      }
    } catch (err) {
      // https://datatracker.ietf.org/doc/html/rfc9126#section-2.3-1
      // > Since initial processing of the pushed authorization request does not
      // > involve resource owner interaction, error codes related to user
      // > interaction, such as "access_denied", are never returned.
      if (err instanceof AuthorizationError && !isPARResponseError(err.error)) {
        throw new InvalidRequestError(err.error_description, err)
      }
      throw err
    }
  }

  private async processAuthorizationRequest(
    client: Client,
    deviceId: DeviceId,
    deviceMetadata: RequestMetadata,
    query: OAuthAuthorizationRequestQuery,
  ): Promise<{
    parameters: OAuthAuthorizationRequestParameters
    requestUri: RequestUri
  }> {
    // PAR
    if ('request_uri' in query) {
      const requestUri = parseRequestUri(query.request_uri, {
        path: ['query', 'request_uri'],
      })
      return this.requestManager.get(requestUri, deviceId, client.id)
    }

    // https://datatracker.ietf.org/doc/html/rfc9126#section-4
    //
    // > [...] the authorization server will refuse, using the "invalid_request"
    // > error code, to process any request to the authorization endpoint that
    // > does not have a "request_uri" parameter with a value obtained from the
    // > PAR endpoint.
    if (this.metadata.require_pushed_authorization_requests) {
      // @NOTE Not an AuthorizationError, which would redirect the user to a
      // redirect_uri that was never validated against the client metadata.
      throw new InvalidRequestError('Pushed authorization request required')
    }

    // Requests passed by value are created (and stored) here, on behalf of
    // a client that is not authenticated. Pushed authorization requests are
    // rate limited by the PAR endpoint instead.
    //
    // @NOTE Not wrapped in an AuthorizationError, which would redirect the
    // user to a redirect_uri that was not validated yet.
    await this.rateLimitManager.consume('authorization-request', {
      kind: 'authorization',
      deviceId,
      deviceMetadata,
      client,
    })

    // JAR
    if ('request' in query) {
      // @NOTE Since JAR are signed with the client's private key, a JAR *could*
      // technically be used to authenticate the client when requests are
      // created without PAR (i.e. created on the fly by the authorize
      // endpoint). This implementation actually used to support this
      // (un-spec'd) behavior. That support was removed:
      // - Because it was not actually used
      // - Because it was not part of any standard
      // - Because it makes extending the client authentication mechanism more
      //   complex since any extension would not only need to affect the
      //   "private_key_jwt" auth method but also the JAR "request" object.
      const parameters = await this.decodeJAR(client, query)

      return this.requestManager.createAuthorizationRequest(
        client,
        null,
        parameters,
        deviceId,
      )
    }

    // "Regular" authorization request (created on the fly by directing the user
    // to the authorization endpoint with all the parameters in the url).
    return this.requestManager.createAuthorizationRequest(
      client,
      null,
      query,
      deviceId,
    )
  }

  /**
   * Processes a request to the authorization endpoint: either a reference to
   * a request created through
   * {@link OAuthProvider.pushedAuthorizationRequest PAR}, or an authorization
   * request passed by value (as a request object or as plain parameters).
   *
   * Requests passed by value are refused when PAR is required (see
   * {@link CustomMetadata.require_pushed_authorization_requests}), and are
   * otherwise rate limited by client and IP address (the
   * `authorization-request` policy).
   *
   * @see {@link https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-11#section-4.1.1}
   * @see {@link https://datatracker.ietf.org/doc/html/rfc9126#section-4}
   */
  public async authorize(
    query: OAuthAuthorizationRequestQuery,
    { deviceId, deviceMetadata }: DeviceInfo,
  ): Promise<AuthorizationResultRedirect | AuthorizationResultAuthorize> {
    const { issuer } = this

    const client = await this.clientManager.getClient(query.client_id)

    const { parameters, requestUri } = await this.processAuthorizationRequest(
      client,
      deviceId,
      deviceMetadata,
      query,
    )

    try {
      const sessions = (
        await this.accountManager.listDeviceAccounts(deviceId)
      ).map((deviceAccount) => ({
        account: deviceAccount.account,

        // @TODO Return the session expiration date instead of a boolean to
        // avoid having to rely on a leeway when "accepting" the request.
        loginRequired:
          parameters.prompt === 'login' ||
          this.checkLoginRequired(deviceAccount),
        consentRequired: this.checkConsentRequired(
          parameters,
          deviceAccount.authorizedClients.get(client.id),
        ),
      }))

      // https://openid.net/specs/openid-connect-core-1_0.html#AuthRequest

      // prompt=select_account
      //
      // > The Authorization Server SHOULD prompt the End-User to select a user
      // > account. This enables an End-User who has multiple accounts at the
      // > Authorization Server to select amongst the multiple accounts that
      // > they might have current sessions for. If it cannot obtain an account
      // > selection choice made by the End-User, it MUST return an error,
      // > typically account_selection_required.
      if (parameters.prompt === 'select_account' && !sessions.length) {
        throw new AccountSelectionRequiredError(parameters)
      }

      const ssoSessions = sessions
        .filter(hasActiveAccount)
        .filter(matchesHint, parameters)

      // prompt=none
      //
      // > The Authorization Server MUST NOT display any authentication or
      // > consent user interface pages. An error is returned if an End-User is
      // > not already authenticated or the Client does not have pre-configured
      // > consent for the requested Claims or does not fulfill other conditions
      // > for processing the request. The error code will typically be
      // > login_required, interaction_required, or another code defined in
      // > Section 3.1.2.6. This can be used as a method to check for existing
      // > authentication and/or consent.
      if (parameters.prompt === 'none') {
        if (ssoSessions.length > 1) {
          throw new AccountSelectionRequiredError(parameters)
        }
        if (ssoSessions.length < 1) {
          throw new LoginRequiredError(parameters)
        }

        const ssoSession = ssoSessions[0]!
        if (ssoSession.loginRequired) {
          throw new LoginRequiredError(parameters)
        }
        if (ssoSession.consentRequired) {
          throw new ConsentRequiredError(parameters)
        }

        const { code } = await this.requestManager.setAuthorized(
          requestUri,
          client,
          ssoSession.account,
          deviceId,
          deviceMetadata,
        )

        return { issuer, parameters, redirect: { code } }
      }

      // Automatic SSO when a hint was provided that matches a single session
      if (parameters.prompt == null && parameters.login_hint != null) {
        if (ssoSessions.length === 1) {
          const ssoSession = ssoSessions[0]!
          if (!ssoSession.loginRequired && !ssoSession.consentRequired) {
            const { code } = await this.requestManager.setAuthorized(
              requestUri,
              client,
              ssoSession.account,
              deviceId,
              deviceMetadata,
            )

            return { issuer, parameters, redirect: { code } }
          }
        }
      }

      const permissionSets = await this.lexiconManager
        .getPermissionSetsFromScope(parameters.scope)
        .catch((cause) => {
          throw new AuthorizationError(
            parameters,
            'Unable to retrieve permission sets',
            'invalid_scope',
            cause,
          )
        })

      const spacePermissions = listSpacePermissions(
        parameters.scope ?? [],
        (nsid) => permissionSets.get(nsid),
      )

      return {
        issuer,
        client,
        parameters,
        requestUri,
        sessions: sessions
          // Strip un-necessary information (like consentRequired)
          .map(({ account, loginRequired }) => ({ account, loginRequired })),
        selectedDid:
          parameters.prompt == null ||
          parameters.prompt === 'login' ||
          parameters.prompt === 'consent'
            ? sessions.find(matchesHint, parameters)?.account.did
            : undefined,
        loginHint: await resolveLoginHint(
          parameters.login_hint,
          this.accountManager,
        ),
        permissionSets,
        spaces: await this.lexiconManager
          .getSpacesFromPermissions(spacePermissions)
          .catch((cause) => {
            throw new AuthorizationError(
              parameters,
              'Unable to retrieve space declarations',
              'invalid_scope',
              cause,
            )
          }),
        spaceHandles: await resolveSpaceHandles.call(
          this.identityResolver,
          spacePermissions,
        ),
      }
    } catch (err) {
      try {
        await this.requestManager.delete(requestUri)
      } catch {
        // There are two error here. Better keep the outer one.
        //
        // @TODO Maybe move this entire code to the /authorize endpoint
        // (allowing to log this error)
      }

      throw AuthorizationError.from(parameters, err)
    }
  }

  public async token(
    clientCredentials: OAuthClientCredentials,
    clientMetadata: RequestMetadata,
    request: OAuthTokenRequest,
    dpopProof: null | DpopProof,
  ): Promise<OAuthTokenResponse> {
    const { client, clientAuth } = await this.authenticateClient(
      clientCredentials,
      dpopProof,
    )

    if (!this.metadata.grant_types_supported?.includes(request.grant_type)) {
      throw new InvalidGrantError(
        `Grant type "${request.grant_type}" is not supported by the server`,
      )
    }

    if (!client.metadata.grant_types.includes(request.grant_type)) {
      throw new InvalidGrantError(
        `"${request.grant_type}" grant type is not allowed for this client`,
      )
    }

    if (request.grant_type === 'authorization_code') {
      return this.authorizationCodeGrant(
        client,
        clientAuth,
        clientMetadata,
        request,
        dpopProof,
      )
    }

    if (request.grant_type === 'refresh_token') {
      return this.refreshTokenGrant(
        client,
        clientAuth,
        clientMetadata,
        request,
        dpopProof,
      )
    }

    throw new InvalidGrantError(
      `Grant type "${request.grant_type}" not supported`,
    )
  }

  protected async compareClientAuth(
    client: Client,
    clientAuth: ClientAuth,
    dpopProof: null | DpopProof,
    initial: {
      parameters: OAuthAuthorizationRequestParameters
      clientId: ClientId
      clientAuth: null | ClientAuth | ClientAuthLegacy
    },
  ): Promise<void> {
    // Fool proofing, ensure that the client is authenticating using the right method
    if (clientAuth.method !== client.metadata.token_endpoint_auth_method) {
      throw new InvalidGrantError(
        `Client authentication method mismatch (expected ${client.metadata.token_endpoint_auth_method}, got ${clientAuth.method})`,
      )
    }

    if (initial.clientId !== client.id) {
      throw new InvalidGrantError(`Token was not issued to this client`)
    }

    const { parameters } = initial
    if (parameters.dpop_jkt) {
      if (!dpopProof) {
        throw new InvalidGrantError(`DPoP proof is required for this request`)
      } else if (parameters.dpop_jkt !== dpopProof.jkt) {
        throw new InvalidGrantError(
          `DPoP proof does not match the expected JKT`,
        )
      }
    }

    if (!initial.clientAuth) {
      // Sessions whose authorization request was not pushed (PAR) were not
      // authenticated when the request was created. Since the token exchange
      // currently taking place *is* authenticated (`clientAuth`), we allow
      // "upgrading" the authentication method (the token created will be bound
      // to the current clientAuth).
      return
    }

    switch (initial.clientAuth.method) {
      case CLIENT_ASSERTION_TYPE_JWT_BEARER: // LEGACY
      case 'private_key_jwt':
        if (clientAuth.method !== 'private_key_jwt') {
          throw new InvalidGrantError(
            `Client authentication method mismatch (expected ${initial.clientAuth.method})`,
          )
        }
        if (
          clientAuth.kid !== initial.clientAuth.kid ||
          clientAuth.alg !== initial.clientAuth.alg ||
          clientAuth.jkt !== initial.clientAuth.jkt
        ) {
          throw new InvalidGrantError(
            `The session was initiated with a different key than the client assertion currently used`,
          )
        }
        break
      case 'none':
        // @NOTE We allow the client to "upgrade" to a confidential client if
        // the session was initially created without client authentication.
        break
      default:
        throw new InvalidGrantError(
          // @ts-expect-error (future proof, backwards compatibility)
          `Invalid method "${initial.clientAuth.method}"`,
        )
    }
  }

  protected async authorizationCodeGrant(
    client: Client,
    clientAuth: ClientAuth,
    clientMetadata: RequestMetadata,
    input: OAuthAuthorizationCodeGrantTokenRequest,
    dpopProof: null | DpopProof,
  ): Promise<OAuthTokenResponse> {
    const code = await codeSchema
      .parseAsync(input.code, { path: ['code'] })
      .catch((err) => {
        const msg = formatError(err, 'Invalid code')
        throw new InvalidGrantError(msg, err)
      })

    const data = await this.requestManager
      .consumeCode(code)
      .catch(async (err) => {
        // Code not found in request manager: delete the existing OAuth session
        // if the code was replayed (already converted into a token)
        const tokenInfo = await this.tokenManager.findByCode(code)
        if (tokenInfo) {
          await this.tokenManager.deleteToken(tokenInfo.id)
        }

        throw InvalidGrantError.from(err, `Invalid code`)
      })

    // @NOTE at this point, the request data was removed from the store and only
    // exists in memory here (in the "data" variable). Because of this, any
    // error thrown after this point will permanently cause the request data to
    // be lost.

    await this.compareClientAuth(client, clientAuth, dpopProof, data)

    // If the DPoP proof was not provided earlier (PAR / authorize), let's add
    // it now.
    const parameters =
      dpopProof &&
      client.metadata.dpop_bound_access_tokens &&
      !data.parameters.dpop_jkt
        ? { ...data.parameters, dpop_jkt: dpopProof.jkt }
        : data.parameters

    await this.validateCodeGrant(parameters, input)

    const accountData = await this.accountManager.getAccount(data.did)

    if (!accountData) {
      throw new InvalidGrantError('Account no longer exists')
    }

    return this.tokenManager.createToken(
      client,
      clientAuth,
      clientMetadata,
      accountData.account,
      data.deviceId,
      parameters,
      code,
    )
  }

  protected async validateCodeGrant(
    parameters: OAuthAuthorizationRequestParameters,
    input: OAuthAuthorizationCodeGrantTokenRequest,
  ): Promise<void> {
    if (parameters.redirect_uri !== input.redirect_uri) {
      throw new InvalidGrantError(
        'The redirect_uri parameter must match the one used in the authorization request',
      )
    }

    if (parameters.code_challenge) {
      if (!input.code_verifier) {
        throw new InvalidGrantError('code_verifier is required')
      }
      if (input.code_verifier.length < 43) {
        throw new InvalidGrantError('code_verifier too short')
      }
      switch (parameters.code_challenge_method) {
        case undefined: // default is "plain"
        case 'plain':
          if (parameters.code_challenge !== input.code_verifier) {
            throw new InvalidGrantError('Invalid code_verifier')
          }
          break

        case 'S256': {
          const inputChallenge = Buffer.from(
            parameters.code_challenge,
            'base64',
          )
          const computedChallenge = createHash('sha256')
            .update(input.code_verifier)
            .digest()
          if (inputChallenge.compare(computedChallenge) !== 0) {
            throw new InvalidGrantError('Invalid code_verifier')
          }
          break
        }

        default:
          // Should never happen (because request validation should catch this)
          throw new Error(`Unsupported code_challenge_method`)
      }
      const unique = await this.replayManager.uniqueCodeChallenge(
        parameters.code_challenge,
      )
      if (!unique) {
        throw new InvalidGrantError('Code challenge already used')
      }
    } else if (input.code_verifier !== undefined) {
      throw new InvalidRequestError("code_challenge parameter wasn't provided")
    }
  }

  protected async refreshTokenGrant(
    client: Client,
    clientAuth: ClientAuth,
    clientMetadata: RequestMetadata,
    input: OAuthRefreshTokenGrantTokenRequest,
    dpopProof: null | DpopProof,
  ): Promise<OAuthTokenResponse> {
    const refreshToken = await refreshTokenSchema
      .parseAsync(input.refresh_token, { path: ['refresh_token'] })
      .catch((err) => {
        const msg = formatError(err, 'Invalid refresh token')
        throw new InvalidGrantError(msg, err)
      })

    const tokenInfo = await this.tokenManager.consumeRefreshToken(refreshToken)

    try {
      const { data } = tokenInfo
      const now = new Date()

      await this.compareClientAuth(client, clientAuth, dpopProof, data)
      await this.validateRefreshGrant(client, data, now)

      return await this.tokenManager.rotateToken(
        client,
        clientAuth,
        clientMetadata,
        tokenInfo,
        now,
      )
    } catch (err) {
      await this.tokenManager.deleteToken(tokenInfo.id)

      throw err
    }
  }

  protected async validateRefreshGrant(
    client: Client,
    data: TokenData,
    now = new Date(),
  ): Promise<void> {
    if (!client.metadata.grant_types.includes('refresh_token')) {
      throw new InvalidGrantError(`Refresh token grant not allowed`)
    }

    const sessionAge = now.getTime() - data.createdAt.getTime()

    if (sessionAge > client.sessionLifetime) {
      throw new InvalidGrantError(`Session expired`)
    }

    const refreshAge = now.getTime() - data.updatedAt.getTime()
    if (refreshAge > client.refreshLifetime) {
      throw new InvalidGrantError(`Refresh token expired`)
    }
  }

  /**
   * @see {@link https://datatracker.ietf.org/doc/html/rfc7009#section-2.1 rfc7009}
   */
  public async revoke(
    clientCredentials: OAuthClientCredentials,
    { token }: OAuthTokenIdentification,
    dpopProof: null | DpopProof,
  ) {
    // > The authorization server first validates the client credentials (in
    // > case of a confidential client)
    const { client, clientAuth } = await this.authenticateClient(
      clientCredentials,
      dpopProof,
    )

    const tokenInfo = await this.tokenManager.findToken(token)
    if (tokenInfo) {
      // > [...] and then verifies whether the token was issued to the client
      // > making the revocation request.
      const { data } = tokenInfo
      await this.compareClientAuth(client, clientAuth, dpopProof, data)

      // > In the next step, the authorization server invalidates the token. The
      // > invalidation takes place immediately, and the token cannot be used
      // > again after the revocation.
      await this.tokenManager.deleteToken(tokenInfo.id)
    }
  }

  protected override async decodeToken(
    tokenType: OAuthTokenType,
    token: OAuthAccessToken,
    dpopProof: null | DpopProof,
  ): Promise<AccessTokenPayload> {
    const tokenPayload = await super.decodeToken(tokenType, token, dpopProof)

    if (this.accessTokenMode !== AccessTokenMode.stateless) {
      // @NOTE in non stateless mode, some claims can be omitted (most notably
      // "scope"). We load the token claims here (allowing to ensure that the
      // token is still valid, and to retrieve a (potentially updated) set of
      // claims).

      const tokenClaims = await this.tokenManager.loadTokenClaims(
        tokenType,
        tokenPayload,
      )

      Object.assign(tokenPayload, tokenClaims)
    }

    return tokenPayload
  }
}

function matchesHint(
  this: OAuthAuthorizationRequestParameters,
  { account }: { account: Account },
): boolean {
  const hint = this.login_hint
  if (!hint) return false

  return account.did === hint || account.handle === hint
}

function hasActiveAccount({ account }: { account: Account }): boolean {
  return !account.deactivated
}
