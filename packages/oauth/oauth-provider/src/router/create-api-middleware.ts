import type { IncomingMessage, ServerResponse } from 'node:http'
import createHttpError from 'http-errors'
import { z } from 'zod'
import { type Did, didSchema } from '@atproto/did'
import { signedJwtSchema } from '@atproto/jwk'
import type {
  ActiveAccountSession,
  ActiveOAuthSession,
  ApiEndpoints,
  Session,
} from '@atproto/oauth-provider-api'
import { API_ENDPOINT_PREFIX } from '@atproto/oauth-provider-api'
import {
  type OAuthAuthorizationRequestParameters,
  type OAuthRedirectUri,
  type OAuthResponseMode,
  oauthRedirectUriSchema,
  oauthResponseModeSchema,
  oauthScopeSchema,
} from '@atproto/oauth-types'
import type { ISODatetimeString } from '@atproto/syntax'
import type { Client } from '../client/client.js'
import { type DeviceId, deviceIdSchema } from '../device/device-id.js'
import { AuthorizationError } from '../errors/authorization-error.js'
import {
  type ErrorPayload,
  buildErrorPayload,
  buildErrorStatus,
} from '../errors/error-parser.js'
import { InvalidRequestError } from '../errors/invalid-request-error.js'
import { WWWAuthenticateError } from '../errors/www-authenticate-error.js'
import { hcaptchaTokenSchema } from '../lib/hcaptcha.js'
import {
  type JsonResponse,
  type Middleware,
  type RequestMetadata,
  Router,
  type RouterCtx,
  type SubCtx,
  flushStream,
  jsonHandler,
  parseHttpRequest,
  subCtx,
  validateFetchMode,
  validateFetchSite,
  validateOrigin,
  validateReferrer,
} from '../lib/http/index.js'
import { type RouteCtx, createRoute } from '../lib/http/route.js'
import { localeSchema } from '../lib/util/locale.js'
import type { Awaitable } from '../lib/util/type.js'
import { OAuthError } from '../oauth-errors.js'
import type { OAuthProvider } from '../oauth-provider.js'
import type { Account, AuthorizedClients } from '../oauth-store.js'
import { type RequestUri, requestUriSchema } from '../request/request-uri.js'
import type { AuthorizationRedirectParameters } from '../result/authorization-redirect-parameters.js'
import { tokenIdSchema } from '../token/token-id.js'
import type { AuthorizationTerms } from '../types/authorization-terms.js'
import { emailOtpSchema } from '../types/email-otp.js'
import { emailSchema, newEmailSchema } from '../types/email.js'
import { handleSchema } from '../types/handle.js'
import { identifierSchema } from '../types/indentifier.js'
import { inviteCodeSchema } from '../types/invite-code.js'
import { newPasswordSchema, oldPasswordSchema } from '../types/password.js'
import { validateCsrfToken } from './assets/csrf.js'
import {
  ERROR_REDIRECT_KEYS,
  type OAuthRedirectOptions,
  type OAuthRedirectQueryParameter,
  SUCCESS_REDIRECT_KEYS,
  buildRedirectMode,
  buildRedirectParams,
  buildRedirectUri,
} from './assets/send-redirect.js'
import type { MiddlewareOptions } from './middleware-options.js'

// @TODO Add rate limits to the remaining routes: /oauth/token, /oauth/revoke,
// and the account API routes not covered by RateLimitManager policies (e.g.
// verify-handle-availability, authenticated account management).

export function createApiMiddleware<
  Ctx extends object | void = void,
  Req extends IncomingMessage = IncomingMessage,
  Res extends ServerResponse = ServerResponse,
>(
  server: OAuthProvider,
  { onError }: MiddlewareOptions<Req, Res>,
): Middleware<Ctx, Req, Res> {
  const issuerUrl = new URL(server.issuer)
  const issuerOrigin = issuerUrl.origin
  const router = new Router<Ctx, Req, Res>(issuerUrl)

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/verify-handle-availability',
      schema: z.object({ handle: handleSchema }).strict(),
      async handler() {
        await server.accountManager.verifyHandleAvailability(this.input.handle)
        return { json: { available: true } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/sign-up',
      schema: z
        .object({
          locale: localeSchema,
          handle: handleSchema,
          email: newEmailSchema,
          password: newPasswordSchema,
          remember: z.boolean().optional(),
          inviteCode: inviteCodeSchema.optional(),
          hcaptchaToken: hcaptchaTokenSchema.optional(),
        })
        .strict(),
      rotateDeviceCookies: true,
      async handler() {
        const { deviceId, deviceMetadata, input, requestUri } = this

        await server.rateLimitManager.consume('sign-up', {
          kind: 'device',
          deviceId,
          deviceMetadata,
          data: { action: 'sign-up', input },
        })

        const clientId = requestUri
          ? await server.requestManager.peekClientId(requestUri)
          : undefined

        const { account, remembered } =
          await server.accountManager.createAccount(
            deviceId,
            deviceMetadata,
            input,
            clientId,
          )

        const ephemeralToken = remembered
          ? undefined
          : await server.signer.createEphemeralToken({
              sub: account.did,
              deviceId,
              requestUri,
            })

        const json = { account, ephemeralToken }
        return { json }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/sign-in',
      schema: z
        .object({
          locale: localeSchema,
          identifier: identifierSchema,
          password: z.union([oldPasswordSchema, newPasswordSchema]),
          emailOtp: emailOtpSchema.optional(),
          remember: z.boolean().optional(),
          hcaptchaToken: hcaptchaTokenSchema.optional(),
        })
        .strict(),
      rotateDeviceCookies: true,
      async handler() {
        const { deviceId, deviceMetadata, requestUri, input } = this

        await server.rateLimitManager.consume('sign-in', {
          kind: 'device',
          deviceId,
          deviceMetadata,
          data: { action: 'sign-in', input },
        })

        // Look up the client identifier associated with the pending OAuth
        // request, if any, so it can be surfaced to the sign-in hooks.
        const clientId = requestUri
          ? await server.requestManager.peekClientId(requestUri)
          : undefined

        const { account, remembered } =
          await server.accountManager.authenticateAccount(
            deviceId,
            deviceMetadata,
            input,
            clientId,
          )

        // If the user was not "remembered", it's device-account association was
        // removed and any future interaction will require an ephemeral token
        // to authenticate the user.
        const ephemeralToken = remembered
          ? undefined
          : await server.signer.createEphemeralToken({
              sub: account.did,
              deviceId,
              requestUri,
            })

        return { json: { account, ephemeralToken } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/sign-out',
      schema: z.object({ did: didSchema }).strict(),
      rotateDeviceCookies: true,
      async handler() {
        await server.accountManager.signOut(this.deviceId, this.input.did)

        return { json: { success: true } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/reset-password-request',
      schema: z
        .object({
          identifier: identifierSchema,
          locale: localeSchema,
          hcaptchaToken: hcaptchaTokenSchema.optional(),
        })
        .strict(),
      async handler() {
        const { deviceId, deviceMetadata, input } = this

        await server.rateLimitManager.consume('reset-password-request', {
          kind: 'device',
          deviceId,
          deviceMetadata,
          data: { action: 'reset-password-request', input },
        })

        await server.accountManager.resetPasswordRequest(
          deviceId,
          deviceMetadata,
          input,
        )
        return { json: { success: true } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/reset-password-confirm',
      schema: z
        .object({
          token: emailOtpSchema,
          password: newPasswordSchema,
          hcaptchaToken: hcaptchaTokenSchema.optional(),
        })
        .strict(),
      async handler() {
        const { deviceId, deviceMetadata, input } = this

        await server.rateLimitManager.consume('reset-password-confirm', {
          kind: 'device',
          deviceId,
          deviceMetadata,
          data: { action: 'reset-password-confirm', input },
        })

        await server.accountManager.resetPasswordConfirm(
          deviceId,
          deviceMetadata,
          input,
        )
        return { json: { success: true } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/update-email-request',
      schema: z
        .object({
          did: didSchema,
          locale: localeSchema.optional(),
        })
        .strict(),
      async handler(req, res) {
        const { account } = await authenticate.call(this, req, res)

        const { tokenRequired } =
          await server.accountManager.updateEmailRequest(
            this.deviceId,
            this.deviceMetadata,
            this.input,
            account,
          )

        return { json: { tokenRequired } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/update-email-confirm',
      schema: z
        .object({
          did: didSchema,
          email: newEmailSchema,
          token: emailOtpSchema.optional(),
          locale: localeSchema.optional(),
        })
        .strict(),
      async handler(req, res) {
        let { account } = await authenticate.call(this, req, res)

        account = await server.accountManager.updateEmailConfirm(
          this.deviceId,
          this.deviceMetadata,
          this.input,
          account,
        )

        return { json: { account } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/verify-email-request',
      schema: z
        .object({
          did: didSchema,
          locale: localeSchema.optional(),
        })
        .strict(),
      async handler(req, res) {
        const { account } = await authenticate.call(this, req, res)

        await server.accountManager.verifyEmailRequest(
          this.deviceId,
          this.deviceMetadata,
          this.input,
          account,
        )

        return { json: { success: true } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/verify-email-confirm',
      schema: z
        .object({
          did: didSchema,
          token: emailOtpSchema,
          email: emailSchema,
        })
        .strict(),
      async handler(req, res) {
        let { account } = await authenticate.call(this, req, res)

        account = await server.accountManager.verifyEmailConfirm(
          this.deviceId,
          this.deviceMetadata,
          this.input,
          account,
        )

        return { json: { account } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/confirm-email',
      schema: z
        .object({
          token: emailOtpSchema,
          hcaptchaToken: hcaptchaTokenSchema.optional(),
        })
        .strict(),
      async handler() {
        const { deviceId, deviceMetadata, input } = this

        await server.rateLimitManager.consume('confirm-email', {
          kind: 'device',
          deviceId,
          deviceMetadata,
          data: { action: 'confirm-email', input },
        })

        await server.accountManager.confirmEmail(
          deviceId,
          deviceMetadata,
          input,
        )
        return { json: { success: true } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/enable-email-otp',
      schema: z
        .object({
          did: didSchema,
          locale: localeSchema.optional(),
        })
        .strict(),
      async handler(req, res) {
        let { account } = await authenticate.call(this, req, res)

        account = await server.accountManager.enableEmailAuthFactor(
          this.deviceId,
          this.deviceMetadata,
          this.input,
          account,
        )

        return { json: { account } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/disable-email-otp',
      schema: z
        .object({
          did: didSchema,
          token: emailOtpSchema.optional(),
          locale: localeSchema.optional(),
        })
        .strict(),
      async handler(req, res) {
        let { account } = await authenticate.call(this, req, res)

        // @NOTE Phase 1 (no token provided) will cause an
        // SecondAuthenticationFactorRequiredError to be thrown, prompting the
        // client to provide the required token. Phase 2 (with a valid token)
        // will then disable the factor.
        account = await server.accountManager.disableEmailAuthFactor(
          this.deviceId,
          this.deviceMetadata,
          this.input,
          account,
        )

        return { json: { account } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/update-handle',
      schema: z
        .object({
          did: didSchema,
          handle: handleSchema,
        })
        .strict(),
      async handler(req, res) {
        let { account } = await authenticate.call(this, req, res)

        account = await server.accountManager.updateHandle(
          this.deviceId,
          this.deviceMetadata,
          this.input,
          account,
        )

        return { json: { account } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/deactivate-account',
      schema: z.object({ did: didSchema }).strict(),
      async handler(req, res) {
        let { account } = await authenticate.call(this, req, res)

        if (!account.deactivated) {
          account = await server.accountManager.deactivateAccount(
            this.deviceId,
            this.deviceMetadata,
            account,
          )
        }

        return { json: { account } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/reactivate-account',
      schema: z.object({ did: didSchema }).strict(),
      async handler(req, res) {
        let { account } = await authenticate.call(this, req, res)

        if (account.deactivated) {
          account = await server.accountManager.reactivateAccount(
            this.deviceId,
            this.deviceMetadata,
            account,
          )
        }

        return { json: { account } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/delete-account-request',
      schema: z
        .object({ did: didSchema, locale: localeSchema.optional() })
        .strict(),
      async handler(req, res) {
        const { account } = await authenticate.call(this, req, res)

        await server.accountManager.deleteAccountRequest(
          this.deviceId,
          this.deviceMetadata,
          this.input,
          account,
        )

        return { json: { success: true } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/delete-account-confirm',
      schema: z
        .object({
          did: didSchema,
          token: emailOtpSchema,
          password: oldPasswordSchema,
        })
        .strict(),
      async handler(req, res) {
        const { account } = await authenticate.call(this, req, res)

        await server.accountManager.deleteAccountConfirm(
          this.deviceId,
          this.deviceMetadata,
          this.input,
          account,
        )

        return { json: { success: true } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'GET',
      endpoint: '/device-sessions',
      schema: undefined,
      async handler() {
        const deviceAccounts = await server.accountManager.listDeviceAccounts(
          this.deviceId,
        )

        const json = deviceAccounts.map((deviceAccount): Session => ({
          account: deviceAccount.account,
          loginRequired: server.checkLoginRequired(deviceAccount),
        }))

        return { json }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'GET',
      endpoint: '/oauth-sessions',
      schema: z.object({ did: didSchema }).strict(),
      async handler(req, res) {
        const { account } = await authenticate.call(this, req, res)

        const tokenInfos = await server.tokenManager.listAccountTokens(
          account.did,
        )

        const clientIds = tokenInfos.map((tokenInfo) => tokenInfo.data.clientId)

        const clients = await server.clientManager.loadClients(clientIds, {
          onError: (err, clientId) => {
            onError?.(req, res, err, `Failed to load client ${clientId}`)
            return undefined // metadata won't be available in the UI
          },
        })

        const json = tokenInfos
          .filter(({ data }) => {
            // Remove sessions that are expired, based on the maximum possible
            // lifetime of a session. The client metadata is needed to determine
            // the actual session and refresh lifetimes.

            const client = clients.get(data.clientId)

            // We were not able to load the client (see onError callback above).
            // In this case, we will keep the session in the list, and let the
            // UI show them as "broken" sessions (based on the absence of the
            // clientMetadata in ActiveOAuthSession).
            if (!client) return true

            const sessionAge = Date.now() - data.createdAt.getTime()
            if (sessionAge > client.sessionLifetime) return false

            const refreshAge = Date.now() - data.updatedAt.getTime()
            if (refreshAge > client.refreshLifetime) return false

            // If the client cannot refresh, then the session is only valid if
            // it has not yet expired.
            if (!client.metadata.grant_types.includes('refresh_token')) {
              return data.expiresAt.getTime() > Date.now()
            }

            return true
          })
          .map(({ id, data }): ActiveOAuthSession => {
            return {
              tokenId: id,

              createdAt: data.createdAt.toISOString() as ISODatetimeString,
              updatedAt: data.updatedAt.toISOString() as ISODatetimeString,

              clientId: data.clientId,
              clientMetadata: clients.get(data.clientId)?.metadata,

              active: data.expiresAt.getTime() > Date.now(),
              scope: data.parameters.scope,
            }
          })

        return { json }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'GET',
      endpoint: '/account-sessions',
      schema: z.object({ did: didSchema }).strict(),
      async handler(req, res) {
        const { account } = await authenticate.call(this, req, res)

        const deviceAccounts = await server.accountManager.listAccountDevices(
          account.did,
        )

        const json = deviceAccounts.map(
          (accountSession): ActiveAccountSession => ({
            deviceId: accountSession.deviceId,
            deviceMetadata: {
              ipAddress: accountSession.deviceData.ipAddress,
              userAgent: accountSession.deviceData.userAgent,
              lastSeenAt:
                accountSession.deviceData.lastSeenAt.toISOString() as ISODatetimeString,
            },

            isCurrentDevice: accountSession.deviceId === this.deviceId,
          }),
        )

        return { json }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/revoke-account-session',
      schema: z.object({ did: didSchema, deviceId: deviceIdSchema }).strict(),
      async handler() {
        // @NOTE This route is not authenticated. If a user is able to steal
        // another user's session cookie, we allow them to revoke the device
        // session.

        await server.accountManager.signOut(this.input.deviceId, this.input.did)

        return { json: { success: true } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/revoke-oauth-session',
      schema: z.object({ did: didSchema, tokenId: tokenIdSchema }).strict(),
      async handler(req, res) {
        const { account } = await authenticate.call(this, req, res)

        const tokenInfo = await server.tokenManager.getTokenInfo(
          this.input.tokenId,
        )

        if (!tokenInfo || tokenInfo.account.did !== account.did) {
          // report this as though the token was not found
          throw new InvalidRequestError(`Invalid token`)
        }

        await server.tokenManager.deleteToken(tokenInfo.id)

        return { json: { success: true } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/consent-terms',
      schema: z.object({ did: didSchema }).strict(),
      async handler(req, res) {
        if (!this.requestUri) {
          throw new InvalidRequestError(
            'This endpoint can only be used in the context of an OAuth request',
          )
        }

        const { clientId, parameters } = await server.requestManager.get(
          this.requestUri,
          this.deviceId,
        )
        const { account } = await authenticate.call(this, req, res)
        const client = await server.clientManager.getClient(clientId)

        const terms = await getAuthorizationTerms(
          req,
          res,
          client,
          account,
          parameters,
        )

        return { json: { terms } }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/consent',
      schema: z
        .object({
          did: didSchema,
          scope: oauthScopeSchema.optional(),
          acceptedTerms: z.array(z.string()).optional(),
        })
        .strict(),
      async handler(req, res) {
        if (!this.requestUri) {
          throw new InvalidRequestError(
            'This endpoint can only be used in the context of an OAuth request',
          )
        }

        // Any AuthorizationError caught in this block will result in a redirect
        // to the client's redirect_uri with an error.
        try {
          const { clientId, parameters } = await server.requestManager.get(
            this.requestUri,
            this.deviceId,
          )

          // Any error thrown in this block will be transformed into an
          // AuthorizationError.
          try {
            const { account, authorizedClients } = await authenticate.call(
              this,
              req,
              res,
            )

            const client = await server.clientManager.getClient(clientId)

            // Only report the terms the user was asked for and ticked. A
            // consent missing some (e.g. the terms changed while the consent
            // screen was open) still goes through, and they will be asked for
            // again next time.
            const terms = await getAuthorizationTerms(
              req,
              res,
              client,
              account,
              parameters,
            )
            const acceptedTerms = terms.filter((t) =>
              this.input.acceptedTerms?.includes(t.id),
            )

            const { code, parameters: authorizedParameters } =
              await server.requestManager.setAuthorized(
                this.requestUri,
                client,
                account,
                this.deviceId,
                this.deviceMetadata,
                this.input.scope,
                acceptedTerms,
              )

            // If the user approved new scopes, update the authorized client
            // accordingly
            const clientData = authorizedClients.get(clientId)
            const oldAuthorizedScopes = new Set(clientData?.authorizedScopes)
            const newAuthorizedScopes = oldAuthorizedScopes.union(
              new Set(authorizedParameters.scope?.split(' ') ?? []),
            )
            if (
              clientData == null ||
              newAuthorizedScopes.size !== oldAuthorizedScopes.size
            ) {
              await server.accountManager
                .setAuthorizedClient(account, client, {
                  ...clientData,
                  authorizedScopes: [...newAuthorizedScopes],
                })
                .catch((err) => {
                  // Errors are non-critical
                  onError?.(req, res, err, 'Failed to set authorized client')
                })
            }

            const url = buildRedirectUrl(server.issuer, authorizedParameters, {
              code,
            })

            return { json: { url } }
          } catch (err) {
            // Since we have access to the parameters, we can re-throw an
            // AuthorizationError with the redirect_uri parameter.
            throw AuthorizationError.from(parameters, err)
          }
        } catch (err) {
          onError?.(req, res, err, 'Failed to consent authorization request')

          // If any error happened (unauthenticated, invalid request, etc.),
          // lets make sure the request can no longer be used.
          try {
            await server.requestManager.delete(this.requestUri)
          } catch (err) {
            onError?.(req, res, err, 'Failed to delete request')
          }

          if (err instanceof AuthorizationError) {
            try {
              const url = buildRedirectUrl(
                server.issuer,
                err.parameters,
                err.toJSON(),
              )

              return { json: { url } }
            } catch {
              // Unable to build redirect URL, ignore
            }
          }

          // @NOTE Not re-throwing the error here, as the error was already
          // handled by the `onError` callback, and apiRoute (`apiMiddleware`)
          // would call `onError` again.
          return buildErrorJsonResponse(res, err)
        }
      },
    }),
  )

  router.use(
    apiRoute({
      method: 'POST',
      endpoint: '/reject',
      schema: z.object({}).strict(),
      rotateDeviceCookies: true,
      async handler(req, res) {
        const { requestUri } = this
        if (!requestUri) {
          throw new InvalidRequestError(
            'This endpoint can only be used in the context of an OAuth request',
          )
        }

        // Once this endpoint is called, the request will definitely be
        // rejected.
        try {
          // No need to authenticate the user here as they are not authorizing a
          // particular account (CSRF protection is enough).

          // @NOTE that the client could *technically* trigger this endpoint while
          // the user is on the authorize page by forging the request (because the
          // client knows the RequestURI from PAR and has all the info needed to
          // forge the request, including CSRF). This cannot be used as DoS attack
          // as the request ID is not guessable and would only result in a bad UX
          // for misbehaving clients, only for the users of those clients.

          const { parameters } = await server.requestManager.get(
            requestUri,
            this.deviceId,
          )

          const url = buildRedirectUrl(server.issuer, parameters, {
            error: 'access_denied',
            error_description: 'The user rejected the request',
          })

          return { json: { url } }
        } catch (err) {
          onError?.(req, res, err, 'Failed to reject authorization request')

          if (err instanceof AuthorizationError) {
            try {
              const url = buildRedirectUrl(
                server.issuer,
                err.parameters,
                err.toJSON(),
              )

              return { json: { url } }
            } catch {
              // Unable to build redirect URL, ignore
            }
          }

          return buildErrorJsonResponse(res, err)
        } finally {
          await server.requestManager.delete(requestUri).catch((err) => {
            onError?.(req, res, err, 'Failed to delete request')
          })
        }
      },
    }),
  )

  return router.buildMiddleware()

  /**
   * Fails open: if the `getAuthorizationTerms` hook fails, the error is
   * logged and no terms are asked for.
   */
  async function getAuthorizationTerms(
    req: Req,
    res: Res,
    client: Client,
    account: Account,
    parameters: Readonly<OAuthAuthorizationRequestParameters>,
  ): Promise<AuthorizationTerms[]> {
    try {
      return await server.getAuthorizationTerms(client, account, parameters)
    } catch (err) {
      onError?.(req, res, err, 'Failed to get authorization terms')
      return []
    }
  }

  async function authenticate(
    this: ApiContext<void, { did: Did }>,
    req: Req,
    _res: Res,
  ): Promise<{
    account: Account
    authorizedClients: AuthorizedClients
  }> {
    if (req.headers.authorization?.startsWith('Bearer ')) {
      try {
        // If there is an authorization header, verify that the ephemeral token it
        // contains is a jwt bound to the right [sub, device, request].
        const bearer = req.headers.authorization.slice(7)
        const ephemeralToken = signedJwtSchema.parse(bearer)
        const { payload } =
          await server.signer.verifyEphemeralToken(ephemeralToken)

        if (
          payload.sub === this.input.did &&
          payload.deviceId === this.deviceId &&
          payload.requestUri === this.requestUri
        ) {
          const accountData = await server.accountManager.getAccount(
            payload.sub,
          )
          if (accountData) return accountData
          throw new WWWAuthenticateError(
            'unauthorized',
            `User ${payload.sub} does not exist`,
            { Bearer: {} },
          )
        }
      } catch (err) {
        if (err instanceof WWWAuthenticateError) throw err
        throw new WWWAuthenticateError(
          'unauthorized',
          `Invalid or expired bearer token`,
          { Bearer: {} },
          err,
        )
      }
    }

    try {
      // Ensures the "sub" has an active session on the device
      const deviceAccount = await server.accountManager.getDeviceAccount(
        this.deviceId,
        this.input.did,
      )

      // The session exists but was created too long ago
      if (server.checkLoginRequired(deviceAccount)) {
        throw new InvalidRequestError('Login required')
      }

      return deviceAccount
    } catch (err) {
      throw new WWWAuthenticateError(
        'unauthorized',
        `User ${this.input.did} not authenticated on this device`,
        { Bearer: {} },
        err,
      )
    }
  }

  type ApiContext<T extends object | void, I = void> = SubCtx<
    T,
    {
      deviceId: DeviceId
      deviceMetadata: RequestMetadata

      /**
       * The parsed input data (json payload if "POST", query params if "GET").
       */
      input: I

      /**
       * When defined, the request originated from the authorize page.
       */
      requestUri?: RequestUri
    }
  >

  type InferValidation<S extends void | z.ZodTypeAny> = S extends z.ZodTypeAny
    ? z.infer<S>
    : void

  /**
   * The main purpose of this function is to ensure that the endpoint
   * implementation matches its type definition from {@link ApiEndpoints}.
   * @private
   */
  function apiRoute<
    C extends RouterCtx<Ctx>,
    M extends 'GET' | 'POST',
    E extends `/${string}` &
      // Extract all the endpoint path that match the method (allows for
      // auto-complete & better error reporting)
      {
        [E in keyof ApiEndpoints]: ApiEndpoints[E] extends { method: M }
          ? E
          : never
      }[keyof ApiEndpoints],
    S extends // A schema that validates the POST input or GET params
      (ApiEndpoints[E] extends { method: 'POST'; input: infer I }
        ? z.ZodType<I, z.ZodTypeDef, unknown>
        : ApiEndpoints[E] extends { method: 'GET'; params: infer P }
          ? z.ZodType<P, z.ZodTypeDef, unknown>
          : void),
  >(options: {
    method: M
    endpoint: E
    schema: S
    rotateDeviceCookies?: boolean
    handler: (
      this: ApiContext<RouteCtx<C>, InferValidation<S>>,
      req: Req,
      res: Res,
    ) => Awaitable<JsonResponse<ErrorPayload | ApiEndpoints[E]['output']>>
  }): Middleware<C, Req, Res> {
    return createRoute(
      options.method,
      `${API_ENDPOINT_PREFIX}${options.endpoint}`,
      apiMiddleware(options),
    )
  }

  function apiMiddleware<C extends RouterCtx, S extends void | z.ZodTypeAny>({
    method,
    schema,
    rotateDeviceCookies,
    handler,
  }: {
    method: 'GET' | 'POST'
    schema: S
    rotateDeviceCookies?: boolean
    handler: (
      this: ApiContext<C, InferValidation<S>>,
      req: Req,
      res: Res,
    ) => Awaitable<JsonResponse>
  }): Middleware<C, Req, Res> {
    const parseInput: (this: C, req: Req) => Promise<InferValidation<S>> =
      schema == null // No schema means endpoint doesn't accept any input
        ? async function (req) {
            await flushStream(req)
            return undefined
          }
        : method === 'POST'
          ? async function (req) {
              const body = await parseHttpRequest(req, ['json'])
              return schema.parseAsync(body, { path: ['body'] })
            }
          : async function (req) {
              await flushStream(req)
              const query = Object.fromEntries(this.url.searchParams)
              return schema.parseAsync(query, { path: ['query'] })
            }

    return jsonHandler<C, Req, Res>(async function (req, res) {
      try {
        // Prevent caching of API routes
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Pragma', 'no-cache')

        // Prevent CORS requests
        validateFetchMode(req, ['same-origin'])
        validateFetchSite(req, ['same-origin'])
        validateOrigin(req, issuerOrigin)
        const referrer = validateReferrer(req, { origin: issuerOrigin })

        // Ensure we are one the right page
        if (
          // trailing slashes are not allowed
          referrer.pathname !== '/oauth/authorize' &&
          referrer.pathname !== '/account' &&
          !referrer.pathname.startsWith(`/account/`)
        ) {
          throw createHttpError(400, `Invalid referrer ${referrer}`)
        }

        // Check if the request originated from the authorize page
        const requestUri =
          referrer.pathname === '/oauth/authorize'
            ? await requestUriSchema.parseAsync(
                referrer.searchParams.get('request_uri'),
              )
            : undefined

        // Validate CSRF token
        await validateCsrfToken(req, res)

        // Parse and validate the input data
        const input = await parseInput.call(this, req)

        // Load session data, rotating the session cookie if needed
        const { deviceId, deviceMetadata } = await server.deviceManager.load(
          req,
          res,
          rotateDeviceCookies,
        )

        const context: ApiContext<C, InferValidation<S>> = subCtx(this, {
          input,
          requestUri,
          deviceId,
          deviceMetadata,
        })

        return await handler.call(context, req, res)
      } catch (err) {
        onError?.(req, res, err, `Failed to handle API request`)

        // Make sore to always return a JSON response
        return buildErrorJsonResponse(res, err)
      }
    })
  }
}

function buildErrorJsonResponse(res: ServerResponse, err: unknown) {
  if (!res.headersSent && err instanceof OAuthError) {
    for (const [name, value] of err.getResponseHeaders()) {
      res.setHeader(name, value)
      res.appendHeader('Access-Control-Expose-Headers', name)
    }
  }

  // @TODO Rework the API error responses (relying on codes)
  const json = buildErrorPayload(err)
  const status = buildErrorStatus(err)

  return { json, status }
}

function buildRedirectUrl(
  iss: string,
  parameters: OAuthAuthorizationRequestParameters,
  redirect: AuthorizationRedirectParameters,
): string {
  const url = new URL('/oauth/authorize/redirect', iss)

  url.searchParams.set('redirect_mode', buildRedirectMode(parameters))
  url.searchParams.set('redirect_uri', buildRedirectUri(parameters))

  for (const [key, value] of buildRedirectParams(iss, parameters, redirect)) {
    url.searchParams.set(key, value)
  }

  return url.href
}

export function parseRedirectUrl(url: URL): OAuthRedirectOptions {
  if (url.pathname !== '/oauth/authorize/redirect') {
    throw new InvalidRequestError(
      `Invalid redirect URL: ${url.pathname} is not a valid path`,
    )
  }

  const params: [OAuthRedirectQueryParameter, string][] = []

  const state = url.searchParams.get('state')
  if (state) params.push(['state', state])

  const iss = url.searchParams.get('iss')
  if (iss) params.push(['iss', iss])

  if (url.searchParams.has('code')) {
    for (const key of SUCCESS_REDIRECT_KEYS) {
      const value = url.searchParams.get(key)
      if (value != null) params.push([key, value])
    }
  } else if (url.searchParams.has('error')) {
    for (const key of ERROR_REDIRECT_KEYS) {
      const value = url.searchParams.get(key)
      if (value != null) params.push([key, value])
    }
  } else {
    throw new InvalidRequestError(
      'Invalid redirect URL: neither code nor error found',
    )
  }

  try {
    const mode: OAuthResponseMode = oauthResponseModeSchema.parse(
      url.searchParams.get('redirect_mode'),
    )

    const redirectUri: OAuthRedirectUri = oauthRedirectUriSchema.parse(
      url.searchParams.get('redirect_uri'),
    )

    return { mode, redirectUri, params }
  } catch (err) {
    throw InvalidRequestError.from(err, 'Invalid redirect URL')
  }
}
