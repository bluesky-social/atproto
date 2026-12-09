import type { IncomingMessage, ServerResponse } from 'node:http'
import { getVerificationMaterial } from '@atproto/common'
import { type IdResolver, getDidKeyFromMultibase } from '@atproto/identity'
import {
  type JwsAlgorithm,
  type JwsKey,
  JwtExpiredError,
  JwtVerifyError,
  type VerifyOptions,
  decodeJwtUnverified,
} from '@atproto/jwk'
import { importKey } from '@atproto/jwk-node'
import {
  type AtIdentifierString,
  type DidString,
  isDidString,
} from '@atproto/lex-schema'
import { OAuthError } from '@atproto/oauth-provider/errors'
import type {
  OAuthVerifier,
  VerifyTokenPayloadOptions,
} from '@atproto/oauth-provider/verifier'
import {
  type ScopePermissions,
  ScopePermissionsTransition,
} from '@atproto/oauth-scopes'
import {
  CLOCK_SKEW_SEC,
  SpaceSignatureError,
  SpaceTokenError,
  type SpaceTokenType,
  spaceHostAud,
  verifyCredentialSig,
  verifySpaceToken,
} from '@atproto/space'
import { SpaceRef, type SpaceRefString } from '@atproto/syntax'
import {
  AuthRequiredError,
  type Awaitable,
  ForbiddenError,
  InvalidRequestError,
  type MethodAuthContext,
  type MethodAuthVerifier,
  type Params,
  XRPCError,
  parseReqNsid,
  verifyJwt as verifyServiceJwt,
} from '@atproto/xrpc-server'
import type { AccountManager } from './account-manager/account-manager.js'
import type { ActorAccount } from './account-manager/helpers/account.js'
import type {
  AccessOutput,
  AdminTokenOutput,
  EntrywayServiceOutput,
  ModServiceOutput,
  OAuthOutput,
  RefreshOutput,
  ServiceAuthOutput,
  SpaceCredentialOutput,
  UnauthenticatedOutput,
  UserServiceAuthOutput,
} from './auth-output.js'
import { ACCESS_STANDARD, AuthScope, isAuthScope } from './auth-scope.js'
import { softDeleted } from './db/index.js'
import { appendVary } from './util/http.js'
import { timingSafeStringEqual } from './util/timing-safe.js'

export type VerifiedOptions = {
  checkTakedown?: boolean
  checkDeactivated?: boolean
}

export type ScopedOptions<S extends AuthScope = AuthScope> = {
  scopes?: readonly S[]
}

export type ExtraScopedOptions<S extends AuthScope = AuthScope> = {
  additional?: readonly S[]
}

export type AuthorizedOptions<P extends Params = Params> = {
  authorize: (
    permissions: ScopePermissions,
    ctx: MethodAuthContext<P>,
  ) => Awaitable<void>
}

export type AuthVerifierOpts = {
  publicUrl: string
  /** HS256 secret, or the entryway's ES256K public key when `dids.entryway` is set */
  jwtKey: JwsKey
  adminPass: string
  dids: {
    pds: string
    entryway?: string
    modService?: string
  }
  entrywayServiceAuth?: {
    /** did:key form of the entryway's JWT verify key */
    didKey: string
    required: boolean
  }
}

const ENTRYWAY_SERVICE_JWT_MAX_LIFETIME_SEC = 5 * 60
const ENTRYWAY_SERVICE_JWT_CLOCK_TOLERANCE_SEC = 30

export type VerifyBearerJwtOptions<S extends AuthScope = AuthScope> = Pick<
  VerifyOptions,
  'audience' | 'typ' | 'ignoreExpiration'
> & {
  scopes: readonly S[]
}

export type VerifyBearerJwtResult<S extends AuthScope = AuthScope> = {
  sub: DidString
  aud: string
  jti: string | undefined
  scope: S
}

export class AuthVerifier {
  private _publicUrl: string
  private _jwtKey: JwsKey
  private _jwtAlgorithms: readonly JwsAlgorithm[]
  private _adminPass: string
  private _entrywayServiceAuth: AuthVerifierOpts['entrywayServiceAuth']
  public dids: AuthVerifierOpts['dids']

  constructor(
    public accountManager: AccountManager,
    public idResolver: IdResolver,
    public oauthVerifier: OAuthVerifier,
    opts: AuthVerifierOpts,
  ) {
    this._publicUrl = opts.publicUrl
    this._jwtKey = opts.jwtKey
    this._jwtAlgorithms = opts.dids.entryway ? ['ES256K'] : ['HS256']
    this._adminPass = opts.adminPass
    this._entrywayServiceAuth = opts.entrywayServiceAuth
    this.dids = opts.dids
  }

  // verifiers (arrow fns to preserve scope)

  public unauthenticated: MethodAuthVerifier<UnauthenticatedOutput> = (ctx) => {
    setAuthHeaders(ctx.res)

    // @NOTE this auth method is typically used as fallback when no other auth
    // method is applicable. This means that the presence of an "authorization"
    // header means that that header is invalid (as it did not match any of the
    // other auth methods).
    if (ctx.req.headers['authorization']) {
      throw new AuthRequiredError('Invalid authorization header')
    }

    return {
      credentials: null,
    }
  }

  /** @deprecated We are steering away from this auth method */
  public adminToken: MethodAuthVerifier<AdminTokenOutput> = async (ctx) => {
    setAuthHeaders(ctx.res)
    const parsed = parseBasicAuth(ctx.req)
    if (!parsed) {
      throw new AuthRequiredError()
    }
    const { username, password } = parsed
    // Evaluate both comparisons so a wrong username does not skip the password
    const usernameOk = username === 'admin'
    const passwordOk = timingSafeStringEqual(password, this._adminPass)
    if (!usernameOk || !passwordOk) {
      throw new AuthRequiredError()
    }

    return { credentials: { type: 'admin_token' } }
  }

  public modService: MethodAuthVerifier<ModServiceOutput> = async (ctx) => {
    setAuthHeaders(ctx.res)
    if (!this.dids.modService) {
      throw new AuthRequiredError('Untrusted issuer', 'UntrustedIss')
    }
    const payload = await this.verifyServiceJwt(ctx.req, {
      iss: [this.dids.modService, `${this.dids.modService}#atproto_labeler`],
    })
    return {
      credentials: {
        type: 'mod_service',
        did: payload.iss,
      },
    }
  }

  /** @deprecated We are steering away from {@link adminToken} auth. Use {@link modService} instead. */
  public moderator: MethodAuthVerifier<AdminTokenOutput | ModServiceOutput> =
    async (ctx) => {
      const type = extractAuthType(ctx.req)
      if (type === AuthType.BEARER) {
        return this.modService(ctx)
      } else {
        return this.adminToken(ctx)
      }
    }

  public entrywayService: MethodAuthVerifier<EntrywayServiceOutput> = async (
    ctx,
  ) => {
    setAuthHeaders(ctx.res)
    const payload = await this.verifyEntrywayServiceJwt(ctx.req)
    return {
      credentials: {
        type: 'entryway_service',
        did: payload.iss,
      },
    }
  }

  public entrywayServiceOptional: MethodAuthVerifier<
    EntrywayServiceOutput | UnauthenticatedOutput
  > = async (ctx) => {
    if (extractAuthType(ctx.req) === AuthType.BEARER) {
      return this.entrywayService(ctx)
    }
    this.assertEntrywayServiceAuthNotRequired(ctx.res)
    return this.unauthenticated(ctx)
  }

  public adminTokenOrEntrywayService: MethodAuthVerifier<
    AdminTokenOutput | EntrywayServiceOutput
  > = async (ctx) => {
    if (!this._entrywayServiceAuth) {
      return this.adminToken(ctx)
    }
    if (extractAuthType(ctx.req) === AuthType.BEARER) {
      return this.entrywayService(ctx)
    }
    this.assertEntrywayServiceAuthNotRequired(ctx.res)
    return this.adminToken(ctx)
  }

  public moderatorOrEntrywayService: MethodAuthVerifier<
    AdminTokenOutput | ModServiceOutput | EntrywayServiceOutput
  > = async (ctx) => {
    if (extractAuthType(ctx.req) === AuthType.BEARER) {
      return this.isEntrywayIssuedJwt(ctx.req)
        ? this.entrywayService(ctx)
        : this.modService(ctx)
    }
    this.assertEntrywayServiceAuthNotRequired(ctx.res)
    return this.adminToken(ctx)
  }

  protected access<S extends AuthScope>(
    options: VerifiedOptions & Required<ScopedOptions<S>>,
  ): MethodAuthVerifier<AccessOutput<S>> {
    const { scopes, ...statusOptions } = options

    const verifyJwtOptions: VerifyBearerJwtOptions<S> = {
      audience: this.dids.pds,
      typ: 'at+jwt',
      scopes:
        // @NOTE We can reject taken down credentials based on the scope if
        // "checkTakedown" is set.
        statusOptions.checkTakedown && scopes.includes(AuthScope.Takendown as S)
          ? scopes.filter((s) => s !== AuthScope.Takendown)
          : scopes,
    }

    return async (ctx) => {
      setAuthHeaders(ctx.res)

      const { sub: did, scope } = await this.verifyBearerJwt(
        ctx.req,
        verifyJwtOptions,
      )

      await this.verifyStatus(did, statusOptions)

      return {
        credentials: { type: 'access', did, scope },
      }
    }
  }

  public refresh(options?: {
    allowExpired?: boolean
  }): MethodAuthVerifier<RefreshOutput> {
    const verifyOptions: VerifyBearerJwtOptions<AuthScope.Refresh> = {
      ignoreExpiration: options?.allowExpired,
      typ: 'refresh+jwt',
      // when using entryway, proxying refresh credentials
      audience: this.dids.entryway ? this.dids.entryway : this.dids.pds,
      scopes: [AuthScope.Refresh],
    }

    return async (ctx) => {
      setAuthHeaders(ctx.res)

      const result = await this.verifyBearerJwt(ctx.req, verifyOptions)

      const tokenId = result.jti
      if (!tokenId) {
        throw new AuthRequiredError(
          'Unexpected missing refresh token id',
          'MissingTokenId',
        )
      }

      return {
        credentials: {
          type: 'refresh',
          did: result.sub,
          scope: result.scope,
          tokenId,
        },
      }
    }
  }

  public authorization<P extends Params>({
    scopes = ACCESS_STANDARD,
    additional = [],
    ...options
  }: VerifiedOptions &
    ScopedOptions &
    ExtraScopedOptions &
    AuthorizedOptions<P>): MethodAuthVerifier<AccessOutput | OAuthOutput, P> {
    const access = this.access({
      ...options,
      scopes: [...scopes, ...additional],
    })
    const oauth = this.oauth(options)

    return async (ctx) => {
      const type = extractAuthType(ctx.req)

      if (type === AuthType.BEARER) {
        return access(ctx)
      }

      if (type === AuthType.DPOP) {
        return oauth(ctx)
      }

      // Auth headers are set through the access and oauth methods so we only
      // need to set them here if we reach this point
      setAuthHeaders(ctx.res)

      if (type !== null) {
        throw new InvalidRequestError(
          'Unexpected authorization type',
          'InvalidToken',
        )
      }

      throw new AuthRequiredError(undefined, 'AuthMissing')
    }
  }

  public authorizationOrModService<P extends Params>(
    opts: VerifiedOptions & ExtraScopedOptions & AuthorizedOptions<P>,
  ): MethodAuthVerifier<AccessOutput | OAuthOutput | ModServiceOutput, P> {
    const authorization = this.authorization(opts)
    return async (ctx) => {
      try {
        return await this.modService(ctx)
      } catch (err) {
        if (err instanceof AuthRequiredError) {
          return authorization(ctx)
        }
        throw err
      }
    }
  }

  public authorizationOrAdminTokenOptional<P extends Params>(
    opts: VerifiedOptions & ExtraScopedOptions & AuthorizedOptions<P>,
  ): MethodAuthVerifier<
    OAuthOutput | AccessOutput | AdminTokenOutput | UnauthenticatedOutput,
    P
  > {
    const authorization = this.authorization(opts)
    return async (ctx) => {
      const type = extractAuthType(ctx.req)
      if (type === AuthType.BEARER || type === AuthType.DPOP) {
        return authorization(ctx)
      } else if (type === AuthType.BASIC) {
        return this.adminToken(ctx)
      } else {
        return this.unauthenticated(ctx)
      }
    }
  }

  public userServiceAuth: MethodAuthVerifier<UserServiceAuthOutput> = async (
    ctx,
  ) => {
    setAuthHeaders(ctx.res)
    const payload = await this.verifyServiceJwt(ctx.req)
    return {
      credentials: {
        type: 'user_service_auth',
        did: payload.iss,
      },
    }
  }

  /**
   * Service auth for methods whose audience only the handler can derive. It is
   * the handler's job to check {@link ServiceAuthOutput.aud}.
   */
  public serviceAuth: MethodAuthVerifier<ServiceAuthOutput> = async (ctx) => {
    setAuthHeaders(ctx.res)
    const nsid = parseReqNsid(ctx.req)
    const payload = await this.verifyServiceJwt(ctx.req, { audience: null })
    return {
      credentials: {
        type: 'service_auth',
        iss: payload.iss,
        aud: payload.aud,
        lxm: nsid,
      },
    }
  }

  /** Verify the credential and signature; handlers check the space and audience DID. */
  public spaceCredentialAuth: MethodAuthVerifier<SpaceCredentialOutput> =
    async (ctx) => {
      setAuthHeaders(ctx.res)

      const credential = spaceCredentialFromReq(ctx.req)
      const { payload } = await this.verifySpaceToken(credential, 'credential')
      const space = parseSpaceSub(payload.sub)

      if (payload.iss !== space.spaceDid) {
        throw new AuthRequiredError(
          'space credential issuer is not the space authority',
          'BadJwtIss',
        )
      }

      const audience = ctx.req.headers['atproto-space-audience']
      if (!isDidString(audience)) {
        throw new AuthRequiredError(
          'missing or invalid space audience DID',
          'BadSpaceSignature',
        )
      }
      try {
        await verifyCredentialSig(ctx.req.headers, payload.cnf.kid)
      } catch (err) {
        if (err instanceof SpaceSignatureError) {
          throw new AuthRequiredError(err.message, err.code, { cause: err })
        }
        throw err
      }

      const revoked = await this.accountManager.isSpaceCredentialRevoked(
        space.toString(),
        payload.jti,
      )
      if (revoked) {
        throw new AuthRequiredError(
          'space credential has been revoked',
          'CredentialRevoked',
        )
      }

      return {
        credentials: {
          type: 'space_credential',
          iss: space.spaceDid,
          audience,
          space: space.toString(),
        },
      }
    }

  /**
   * Verify a delegation token presented in an `authorizeSpaceSync` request body,
   * returning the account it acts for and the space it names.
   */
  public async verifyDelegationToken(
    token: string,
  ): Promise<{ repo: DidString; space: SpaceRefString }> {
    try {
      const { payload } = await this.verifySpaceToken(token, 'delegation')
      const space = parseSpaceSub(payload.sub)

      // We answer for many authorities, so there's no one fixed audience: derive it
      // from `sub` so a token minted for one authority can't be used at another.
      if (payload.aud !== spaceHostAud(space.spaceDid)) {
        throw new AuthRequiredError(
          'delegation token audience does not match the space authority',
          'BadJwtAudience',
        )
      }

      if (!isDidString(payload.iss)) {
        throw new AuthRequiredError(
          'delegation token issuer is not a DID',
          'BadJwtIss',
        )
      }

      // The space stack accepts the token until ceil(exp) + CLOCK_SKEW_SEC
      const unique = await this.oauthVerifier.replayManager.uniqueSpaceToken(
        'delegation',
        payload.iss,
        payload.jti,
        payload.exp + CLOCK_SKEW_SEC,
      )
      if (!unique) {
        throw new AuthRequiredError(
          'delegation token has already been used',
          'JwtReplayed',
        )
      }

      return { repo: payload.iss, space: space.toString() }
    } catch (err) {
      // The token arrives in the request body rather than as the request's
      // authorization, so a bad one is an invalid request, not an auth failure.
      if (err instanceof AuthRequiredError) {
        throw new InvalidRequestError(err.message, 'InvalidDelegationToken', {
          cause: err,
        })
      }
      throw err
    }
  }

  private async verifySpaceToken<T extends SpaceTokenType>(
    jwtStr: string,
    type: T,
  ) {
    try {
      return await verifySpaceToken(type, jwtStr, {
        getSigningKey: (iss, forceRefresh) =>
          this.resolveSpaceKey(iss, forceRefresh),
      })
    } catch (err) {
      if (err instanceof AuthRequiredError) throw err
      if (err instanceof SpaceTokenError) {
        throw new AuthRequiredError(err.message, err.code, { cause: err })
      }
      throw new AuthRequiredError(
        `Invalid ${type} token: ${err instanceof Error ? err.message : String(err)}`,
        'BadJwt',
        { cause: err },
      )
    }
  }

  private async resolveSpaceKey(
    iss: string,
    forceRefresh: boolean,
  ): Promise<string> {
    const didDoc = await this.idResolver.did.resolve(iss, forceRefresh)
    if (!didDoc) {
      throw new AuthRequiredError(`could not resolve DID: ${iss}`, 'BadJwtIss')
    }
    const material = getVerificationMaterial(didDoc, 'atproto')
    const didKey = material && getDidKeyFromMultibase(material)
    if (!didKey) {
      throw new AuthRequiredError(
        `missing or bad key (#atproto) in did doc: ${iss}`,
        'BadJwtIss',
      )
    }
    return didKey
  }

  public userServiceAuthOptional: MethodAuthVerifier<
    UserServiceAuthOutput | UnauthenticatedOutput
  > = async (ctx) => {
    const type = extractAuthType(ctx.req)
    if (type === AuthType.BEARER) {
      return await this.userServiceAuth(ctx)
    } else {
      return this.unauthenticated(ctx)
    }
  }

  public authorizationOrUserServiceAuth<P extends Params>(
    options: VerifiedOptions &
      ScopedOptions &
      ExtraScopedOptions &
      AuthorizedOptions<P>,
  ): MethodAuthVerifier<UserServiceAuthOutput | OAuthOutput | AccessOutput, P> {
    const authorizationVerifier = this.authorization(options)
    return async (ctx) => {
      if (isDefinitelyServiceAuth(ctx.req)) {
        return this.userServiceAuth(ctx)
      } else {
        return authorizationVerifier(ctx)
      }
    }
  }

  public authorizationOrSpaceCredential<P extends Params>(
    options: VerifiedOptions &
      ScopedOptions &
      ExtraScopedOptions &
      AuthorizedOptions<P>,
  ): MethodAuthVerifier<
    SpaceCredentialOutput | OAuthOutput | AccessOutput | AdminTokenOutput,
    P
  > {
    const authorizationVerifier = this.authorization(options)
    return async (ctx) => {
      if (isSpaceCredentialAuth(ctx.req)) {
        return this.spaceCredentialAuth(ctx)
      } else if (extractAuthType(ctx.req) === AuthType.BASIC) {
        // Read routes accept the admin token, as `sync.*` does.
        return this.adminToken(ctx)
      } else {
        return authorizationVerifier(ctx)
      }
    }
  }

  protected oauth<P extends Params>({
    authorize,
    ...verifyStatusOptions
  }: VerifiedOptions & AuthorizedOptions<P>): MethodAuthVerifier<
    OAuthOutput,
    P
  > {
    const verifyTokenOptions: VerifyTokenPayloadOptions = {
      audience: [this.dids.pds],
      scope: ['atproto'],
    }

    return async (ctx) => {
      setAuthHeaders(ctx.res)

      const { req, res } = ctx

      // https://datatracker.ietf.org/doc/html/rfc9449#section-8.2
      const dpopNonce = this.oauthVerifier.nextDpopNonce()
      if (dpopNonce) {
        res.setHeader('DPoP-Nonce', dpopNonce)
        res.appendHeader('Access-Control-Expose-Headers', 'DPoP-Nonce')
      }

      const originalUrl = req.originalUrl || req.url || '/'
      const url = new URL(originalUrl, this._publicUrl)

      const { scope, sub: did } = await this.oauthVerifier
        .authenticateRequest(
          req.method || 'GET',
          url,
          req.headers,
          verifyTokenOptions,
        )
        .catch((err) => {
          if (err instanceof OAuthError) {
            if (!res.headersSent) {
              for (const [name, value] of err.getResponseHeaders()) {
                res.setHeader(name, value)
                res.appendHeader('Access-Control-Expose-Headers', name)
              }
            }

            throw new XRPCError(err.status, err.error_description, err.error)
          }

          throw err
        })

      if (!isDidString(did)) {
        throw new InvalidRequestError('Malformed token', 'InvalidToken')
      }

      await this.verifyStatus(did, verifyStatusOptions)

      const permissions = new ScopePermissionsTransition(scope?.split(' '))

      // Should never happen
      if (!permissions.scopes.has('atproto')) {
        throw new InvalidRequestError(
          'OAuth token does not have "atproto" scope',
          'InvalidToken',
        )
      }

      await authorize(permissions, ctx)

      return {
        credentials: {
          type: 'oauth',
          did,
          permissions,
        },
      }
    }
  }

  protected async verifyStatus(
    did: DidString,
    options: VerifiedOptions,
  ): Promise<void> {
    if (options.checkDeactivated || options.checkTakedown) {
      await this.findAccount(did, options)
    }
  }

  /**
   * Finds an account by its handle or DID, returning possibly deactivated or
   * taken down accounts (unless `options.checkDeactivated` or
   * `options.checkTakedown` are set to true, respectively).
   */
  public async findAccount(
    handleOrDid: AtIdentifierString,
    options: VerifiedOptions,
  ): Promise<ActorAccount> {
    const account = await this.accountManager.getAccount(handleOrDid, {
      includeDeactivated: true,
      includeTakenDown: true,
    })
    if (!account) {
      // will be turned into ExpiredToken for the client if proxied by entryway
      throw new ForbiddenError('Account not found', 'AccountNotFound')
    }
    if (options.checkTakedown && softDeleted(account)) {
      throw new AuthRequiredError(
        'Account has been taken down',
        'AccountTakedown',
      )
    }
    if (options.checkDeactivated && account.deactivatedAt) {
      throw new AuthRequiredError(
        'Account is deactivated',
        'AccountDeactivated',
      )
    }
    return account
  }

  /**
   * Verifies a legacy session token with {@link JwsKey.verifyJwt}, validates
   * its payload, and wraps token faults into {@link InvalidRequestError}. Our
   * own key's faults propagate (500).
   */
  protected async verifyBearerJwt<S extends AuthScope = AuthScope>(
    req: IncomingMessage,
    { scopes, ...options }: VerifyBearerJwtOptions<S>,
  ): Promise<VerifyBearerJwtResult<S>> {
    const token = bearerTokenFromReq(req)
    if (!token) {
      throw new AuthRequiredError(undefined, 'AuthMissing')
    }

    const { payload } = await this._jwtKey
      .verifyJwt(token, { ...options, algorithms: this._jwtAlgorithms })
      .catch((cause) => {
        if (cause instanceof JwtExpiredError) {
          throw new InvalidRequestError('Token has expired', 'ExpiredToken', {
            cause,
          })
        }
        if (cause instanceof JwtVerifyError) {
          throw new InvalidRequestError(
            'Token could not be verified',
            'InvalidToken',
            { cause },
          )
        }
        throw cause
      })

    const { sub, aud, scope, lxm, cnf, jti } = payload

    if (typeof lxm !== 'undefined') {
      // Service auth tokens should never make it to here. But since service
      // auth tokens do not have a "typ" header, the "typ" check above will not
      // catch them. This check here is mainly to protect against the
      // hypothetical case in which a PDS would issue service auth tokens using
      // its private key.
      throw new InvalidRequestError('Malformed token', 'InvalidToken')
    }
    if (typeof cnf !== 'undefined') {
      // Proof-of-Possession (PoP) tokens are not allowed here
      // https://www.rfc-editor.org/rfc/rfc7800.html
      throw new InvalidRequestError('Malformed token', 'InvalidToken')
    }
    if (typeof sub !== 'string' || !isDidString(sub)) {
      throw new InvalidRequestError('Malformed token', 'InvalidToken')
    }
    if (typeof aud !== 'string' || !aud.startsWith('did:')) {
      throw new InvalidRequestError('Malformed token', 'InvalidToken')
    }
    if (typeof jti !== 'string' && typeof jti !== 'undefined') {
      throw new InvalidRequestError('Malformed token', 'InvalidToken')
    }
    if (!isAuthScope(scope) || !scopes.includes(scope as any)) {
      throw new InvalidRequestError('Bad token scope', 'InvalidToken')
    }

    return { sub, aud, jti, scope: scope as S }
  }

  /** `audience: null` leaves the audience for the caller to check. */
  protected async verifyServiceJwt(
    req: IncomingMessage,
    opts?: { iss?: string[]; audience?: null },
  ) {
    const jwtStr = bearerTokenFromReq(req)
    if (!jwtStr) {
      throw new AuthRequiredError('missing jwt', 'MissingJwt')
    }

    const nsid = parseReqNsid(req)
    const payload = await verifyServiceJwt(
      jwtStr,
      null,
      nsid,
      async (iss, forceRefresh) => {
        if (opts?.iss && !opts.iss.includes(iss)) {
          throw new AuthRequiredError('Untrusted issuer', 'UntrustedIss')
        }
        const [did, serviceId] = iss.split('#')
        const keyId =
          serviceId === 'atproto_labeler' ? 'atproto_label' : 'atproto'
        const didDoc = await this.idResolver.did.resolve(did, forceRefresh)
        if (!didDoc) {
          throw new AuthRequiredError('could not resolve iss did')
        }
        const parsedKey = getVerificationMaterial(didDoc, keyId)
        if (!parsedKey) {
          throw new AuthRequiredError('missing or bad key in did doc')
        }
        const didKey = getDidKeyFromMultibase(parsedKey)
        if (!didKey) {
          throw new AuthRequiredError('missing or bad key in did doc')
        }
        return didKey
      },
    )
    if (
      opts?.audience !== null &&
      payload.aud !== this.dids.pds &&
      (!this.dids.entryway || payload.aud !== this.dids.entryway)
    ) {
      throw new AuthRequiredError(
        'jwt audience does not match service did',
        'BadJwtAudience',
      )
    }
    return payload
  }

  protected async verifyEntrywayServiceJwt(req: IncomingMessage) {
    const entrywayDid = this.dids.entryway
    const didKey = this._entrywayServiceAuth?.didKey
    if (!entrywayDid || !didKey) {
      throw new AuthRequiredError('Untrusted issuer', 'UntrustedIss')
    }

    const jwtStr = bearerTokenFromReq(req)
    if (!jwtStr) {
      throw new AuthRequiredError('missing jwt', 'MissingJwt')
    }

    // @NOTE Unlike this.verifyServiceJwt(), the key comes from config rather
    // than the issuer's DID document, and the entryway is not an accepted
    // audience: these tokens are minted for this PDS only.
    const payload = await verifyServiceJwt(
      jwtStr,
      this.dids.pds,
      parseReqNsid(req),
      async (iss) => {
        if (iss !== entrywayDid) {
          throw new AuthRequiredError('Untrusted issuer', 'UntrustedIss')
        }
        return didKey
      },
    )

    // @NOTE xrpc-server's verifyJwt pins neither "alg" (an empty one skips its
    // algorithm check) nor "typ", and does not bound token lifetime; the
    // entryway token contract requires all three.
    const {
      header: { alg, typ },
      payload: { iat },
    } = decodeServiceJwt(jwtStr)
    if (alg !== 'ES256K') {
      throw new AuthRequiredError(`Invalid jwt algorithm "${alg}"`, 'BadJwtAlg')
    }
    if (typ !== 'JWT') {
      throw new AuthRequiredError(`Invalid jwt type "${typ}"`, 'BadJwtType')
    }
    if (
      typeof iat !== 'number' ||
      iat > Date.now() / 1000 + ENTRYWAY_SERVICE_JWT_CLOCK_TOLERANCE_SEC
    ) {
      throw new AuthRequiredError('jwt iat is missing or invalid', 'BadJwtIat')
    }
    if (payload.exp - iat > ENTRYWAY_SERVICE_JWT_MAX_LIFETIME_SEC) {
      throw new AuthRequiredError('jwt lifetime is too long', 'BadJwtLifetime')
    }

    return payload
  }

  protected isEntrywayIssuedJwt(req: IncomingMessage): boolean {
    if (!this.dids.entryway || !this._entrywayServiceAuth) return false
    const token = bearerTokenFromReq(req)
    if (!token) return false
    try {
      return decodeJwtUnverified(token).payload.iss === this.dids.entryway
    } catch {
      // Malformed tokens are left to the fallback verifier to reject.
      return false
    }
  }

  protected assertEntrywayServiceAuthNotRequired(res: ServerResponse): void {
    if (this._entrywayServiceAuth?.required) {
      setAuthHeaders(res)
      throw new AuthRequiredError('Entryway service auth required')
    }
  }
}

// HELPERS
// ---------

export function isUserOrAdmin(
  auth: AccessOutput | OAuthOutput | AdminTokenOutput | UnauthenticatedOutput,
  did: string,
): boolean {
  if (!auth.credentials) {
    return false
  } else if (auth.credentials.type === 'admin_token') {
    return true
  } else {
    return auth.credentials.did === did
  }
}

enum AuthType {
  BASIC = 'Basic',
  BEARER = 'Bearer',
  DPOP = 'DPoP',
  'ATPROTO-SPACE-CREDENTIAL' = 'Atproto-Space-Credential',
}

const parseAuthorizationHeader = (
  req: IncomingMessage,
): [type: null] | [type: AuthType, token: string] => {
  const authorization = req.headers['authorization']
  if (!authorization) return [null]

  const result = authorization.split(' ')
  if (result.length !== 2) {
    throw new InvalidRequestError(
      'Malformed authorization header',
      'InvalidToken',
    )
  }

  // authorization type is case-insensitive
  const authType = result[0].toUpperCase()

  const type = Object.hasOwn(AuthType, authType) ? AuthType[authType] : null
  if (type) return [type, result[1]]

  throw new InvalidRequestError(
    `Unsupported authorization type: ${result[0]}`,
    'InvalidToken',
  )
}

/**
 * @note Not all service auth tokens are guaranteed to have "lxm" claim, so this
 * function should not be used to verify service auth tokens. It is only used to
 * check if a token is definitely a service auth token.
 */
const isDefinitelyServiceAuth = (req: IncomingMessage): boolean => {
  const token = bearerTokenFromReq(req)
  if (!token) return false
  try {
    return decodeJwtUnverified(token).payload['lxm'] != null
  } catch (err) {
    // Malformed tokens are left to the fallback verifier to reject.
    if (err instanceof JwtVerifyError) return false
    throw err
  }
}

/**
 * Decodes a service JWT whose signature xrpc-server's lenient parser already
 * verified, with the strict syntax of {@link decodeJwtUnverified}.
 */
const decodeServiceJwt = (jwtStr: string) => {
  try {
    return decodeJwtUnverified(jwtStr)
  } catch (cause) {
    if (cause instanceof JwtVerifyError) {
      throw new AuthRequiredError('poorly formatted jwt', 'BadJwt', { cause })
    }
    throw cause
  }
}

const isSpaceCredentialAuth = (req: IncomingMessage): boolean => {
  return extractAuthType(req) === AuthType['ATPROTO-SPACE-CREDENTIAL']
}

const spaceCredentialTokenFromReq = (req: IncomingMessage): string | null => {
  const [type, token] = parseAuthorizationHeader(req)
  return type === AuthType['ATPROTO-SPACE-CREDENTIAL'] ? token : null
}

const spaceCredentialFromReq = (req: IncomingMessage): string => {
  const token = spaceCredentialTokenFromReq(req)
  if (!token) {
    throw new AuthRequiredError('missing space credential', 'MissingJwt')
  }
  return token
}

const parseSpaceSub = (sub: string): SpaceRef => {
  try {
    return SpaceRef.parse(sub)
  } catch {
    throw new AuthRequiredError(
      `space token subject is not a space URI: ${sub}`,
      'BadJwtSub',
    )
  }
}

const extractAuthType = (req: IncomingMessage): AuthType | null => {
  const [type] = parseAuthorizationHeader(req)
  return type
}

export const bearerTokenFromReq = (req: IncomingMessage) => {
  const [type, token] = parseAuthorizationHeader(req)
  return type === AuthType.BEARER ? token : null
}

const parseBasicAuth = (
  req: IncomingMessage,
): { username: string; password: string } | null => {
  try {
    const [type, b64] = parseAuthorizationHeader(req)
    if (type !== AuthType.BASIC) return null
    const decoded = Buffer.from(b64, 'base64').toString('utf8')
    // We must not use split(':') because the password can contain colons
    const colon = decoded.indexOf(':')
    if (colon === -1) return null
    const username = decoded.slice(0, colon)
    const password = decoded.slice(colon + 1)
    return { username, password }
  } catch (err) {
    return null
  }
}

/**
 * The HS256 key of the legacy session tokens: the UTF-8 bytes of
 * `PDS_JWT_SECRET`.
 *
 * @param opts.allowShortSecret - Accept a secret shorter than the 32 bytes
 * RFC 7518 §3.2 requires (legacy deployments).
 * @throws {JwkError} if the secret is too short and that is not allowed
 */
export function createJwtSecretKey(
  secret: string,
  opts?: { allowShortSecret?: boolean },
): JwsKey {
  return importKey(
    { format: 'raw-secret', key: Buffer.from(secret), alg: 'HS256' },
    opts,
  )
}

/**
 * The entryway's ES256K public key, from a compressed or uncompressed SEC1
 * point in hex. The point is checked to be on the curve.
 *
 * @throws {JwkError} if the point is invalid
 */
export function createEntrywayJwtPublicKey(publicKeyHex: string): JwsKey {
  return importKey({ format: 'secp256k1-public', key: publicKeyHex })
}

function setAuthHeaders(res: ServerResponse) {
  res.setHeader('Cache-Control', 'private')
  appendVary(res, 'Authorization')
}
