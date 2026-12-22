import type { AtprotoDid } from '@atproto/did'
import type {
  AtprotoOAuthScope,
  OAuthAuthorizationServerMetadata,
} from '@atproto/oauth-types'
import {
  type Fetch,
  type GetSafeFetchOptions,
  getSafeFetch,
} from '@atproto-labs/fetch'
import { TokenInvalidError } from './errors/token-invalid-error.js'
import { TokenRevokedError } from './errors/token-revoked-error.js'
import { dpopFetchWrapper } from './fetch-dpop.js'
import type { OAuthServerAgent, TokenSet } from './oauth-server-agent.js'
import type { SessionGetter } from './session-getter.js'

const ReadableStream = globalThis.ReadableStream as
  typeof globalThis.ReadableStream | undefined

export type { AtprotoDid, AtprotoOAuthScope }
export type TokenInfo = {
  expiresAt?: Date
  expired?: boolean
  scope: AtprotoOAuthScope
  iss: string
  aud: string
  sub: AtprotoDid
}

export type OAuthSessionOptions = GetSafeFetchOptions

export class OAuthSession {
  protected readonly safeFetch: Fetch
  protected readonly dpopFetch: Fetch

  constructor(
    public readonly server: OAuthServerAgent,
    public readonly sub: AtprotoDid,
    private readonly sessionGetter: SessionGetter,
    options: OAuthSessionOptions,
  ) {
    this.safeFetch = getSafeFetch(options)
    this.dpopFetch = dpopFetchWrapper({
      fetch: options.fetch,
      safeFetch: this.safeFetch,
      key: server.dpopKey,
      supportedAlgs: server.serverMetadata.dpop_signing_alg_values_supported,
      sha256: async (v) => server.runtime.sha256(v),
      nonces: server.dpopNonces,
      isAuthServer: false,
    })
  }

  get did(): AtprotoDid {
    return this.sub
  }

  get serverMetadata(): Readonly<OAuthAuthorizationServerMetadata> {
    return this.server.serverMetadata
  }

  /**
   * @param refresh When `true`, the credentials will be refreshed even if they
   * are not expired. When `false`, the credentials will not be refreshed even
   * if they are expired. When `undefined`, the credentials will be refreshed
   * if, and only if, they are (about to be) expired. Defaults to `undefined`.
   */
  protected async getTokenSet(refresh: boolean | 'auto'): Promise<TokenSet> {
    const { tokenSet } = await this.sessionGetter.getSession(this.sub, refresh)

    return tokenSet
  }

  async getTokenInfo(refresh: boolean | 'auto' = 'auto'): Promise<TokenInfo> {
    const tokenSet = await this.getTokenSet(refresh)
    const expiresAt =
      tokenSet.expires_at == null ? undefined : new Date(tokenSet.expires_at)

    return {
      expiresAt,
      get expired() {
        return expiresAt == null
          ? undefined
          : expiresAt.getTime() < Date.now() - 5e3
      },
      scope: tokenSet.scope,
      iss: tokenSet.iss,
      aud: tokenSet.aud,
      sub: tokenSet.sub,
    }
  }

  async signOut(): Promise<void> {
    try {
      const tokenSet = await this.getTokenSet(false)
      await this.server.revoke(tokenSet.access_token)
    } finally {
      await this.sessionGetter.delStored(
        this.sub,
        new TokenRevokedError(this.sub),
      )
    }
  }

  /**
   * Makes a request to the resource server (the token audience), with the
   * access token and a DPoP proof, refreshing the token when it is expired or
   * rejected.
   *
   * Redirects are followed as `fetch()` does. When a redirect leads to another
   * origin, the `Authorization` header (the access token) is dropped, but the
   * `DPoP` header is forwarded. This is fine: the DPoP proof is only a proof of
   * possession, bound to the access token (`ath` claim) and to the initial
   * request (`htm` and `htu` claims), and grants nothing on its own.
   *
   * @param url - The request path, resolved against the token audience. Should
   * an absolute URL on another origin be passed anyway, the request is made
   * without credentials.
   */
  async fetchHandler(url: `/${string}`, init?: RequestInit): Promise<Response> {
    // This will try and refresh the token if it is known to be expired
    const tokenSet = await this.getTokenSet('auto')

    const serviceUrl = new URL(tokenSet.aud)
    const initialUrl = new URL(url, serviceUrl.origin)

    // The caller passed a full URL. We are not going to send Authorization /
    // Dpop proof headers for mismatched origins. We **will** make the request
    // though. This allows the caller to e.g. follow redirects to other origins,
    // without sending sensitive headers to a different origin, while still
    // using the safe "fetch" handler that was provided to the constructor.
    if (initialUrl.origin !== serviceUrl.origin) {
      return this.safeFetch.call(null, initialUrl, init)
    }

    const initialAuth = `${tokenSet.token_type} ${tokenSet.access_token}`

    const headers = new Headers(init?.headers)
    headers.set('Authorization', initialAuth)

    const initialResponse = await this.dpopFetch.call(null, initialUrl, {
      ...init,
      headers,
    })

    // If the token is not expired, we don't need to refresh it. A response
    // from another origin (reached by following a redirect, without the
    // access token) says nothing about the validity of the token.
    if (
      !isResponseFromOrigin(initialResponse, serviceUrl.origin) ||
      !isInvalidTokenResponse(initialResponse)
    ) {
      return initialResponse
    }

    let tokenSetFresh: TokenSet
    try {
      // Force a refresh
      tokenSetFresh = await this.getTokenSet(true)
    } catch (err) {
      return initialResponse
    }

    // The stream was already consumed. We cannot retry the request. A solution
    // would be to tee() the input stream but that would bufferize the entire
    // stream in memory which can lead to memory starvation. Instead, we will
    // return the original response and let the calling code handle retries.
    if (ReadableStream && init?.body instanceof ReadableStream) {
      return initialResponse
    }

    const finalAuth = `${tokenSetFresh.token_type} ${tokenSetFresh.access_token}`
    const serviceOriginFresh = new URL(tokenSetFresh.aud).origin
    const finalUrl = new URL(url, serviceOriginFresh)

    // The (absolute) URL no longer matches the service origin (e.g. because
    // the PDS changed when refreshing the session). Do not send credentials.
    if (finalUrl.origin !== serviceOriginFresh) {
      headers.delete('Authorization')
      return this.safeFetch.call(null, finalUrl, { ...init, headers })
    }

    headers.set('Authorization', finalAuth)

    const finalResponse = await this.dpopFetch.call(null, finalUrl, {
      ...init,
      headers,
    })

    // The token was successfully refreshed, but is still not accepted by the
    // resource server. This might be due to the resource server not accepting
    // credentials from the authorization server (e.g. because some migration
    // occurred). Any ways, there is no point in keeping the session.
    if (
      isResponseFromOrigin(finalResponse, serviceOriginFresh) &&
      isInvalidTokenResponse(finalResponse)
    ) {
      // @TODO Is there a "softer" way to handle this, e.g. by marking the
      // session as "expired" in the session store, allowing the user to trigger
      // a new login (using login_hint)?
      await this.sessionGetter.delStored(
        this.sub,
        new TokenInvalidError(this.sub),
      )
    }

    return finalResponse
  }
}

/**
 * Whether the response was served by {@link origin}, as opposed to another
 * origin reached by following a redirect.
 */
function isResponseFromOrigin(response: Response, origin: string): boolean {
  if (!response.redirected) return true
  try {
    return new URL(response.url).origin === origin
  } catch {
    return false
  }
}

/**
 * @see {@link https://datatracker.ietf.org/doc/html/rfc6750#section-3}
 * @see {@link https://datatracker.ietf.org/doc/html/rfc9449#name-resource-server-provided-no}
 */
function isInvalidTokenResponse(response: Response) {
  if (response.status !== 401) return false
  const wwwAuth = response.headers.get('WWW-Authenticate')
  return (
    wwwAuth != null &&
    (wwwAuth.startsWith('Bearer ') || wwwAuth.startsWith('DPoP ')) &&
    wwwAuth.includes('error="invalid_token"')
  )
}
