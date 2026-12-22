import {
  type OAuthAuthorizationServerMetadata,
  oauthAuthorizationServerMetadataValidator,
  oauthIssuerIdentifierSchema,
} from '@atproto/oauth-types'
import {
  type Fetch,
  fetchJsonProcessor,
  fetchJsonValidatorProcessor,
  fetchOkProcessor,
} from '@atproto-labs/fetch'
import { pipe } from '@atproto-labs/pipe'
import {
  CachedGetter,
  type GetCachedOptions,
  type SimpleStore,
  type StoreErrorHandler,
  swallowStoreErrors,
} from '@atproto-labs/simple-store'
import { type BoundedSafeFetchOptions, boundedSafeFetch } from './fetch.js'

export type { GetCachedOptions, OAuthAuthorizationServerMetadata }

export type AuthorizationServerMetadataCache = SimpleStore<
  string,
  OAuthAuthorizationServerMetadata
>

export type OAuthAuthorizationServerMetadataResolverOptions =
  BoundedSafeFetchOptions & {
    allowHttpIssuer?: boolean

    /**
     * Called when the metadata cache throws. The cache is best-effort: failures
     * are logged (by default) and degrade to a cache miss + refetch, rather than
     * being propagated.
     */
    onCacheError?: StoreErrorHandler<string>
  }

const oauthAuthorizationServerResponseProcessor = pipe(
  // https://datatracker.ietf.org/doc/html/rfc8414#section-3.2
  fetchOkProcessor({ statusCodes: [200] }),
  fetchJsonProcessor('application/json', true),
  fetchJsonValidatorProcessor(oauthAuthorizationServerMetadataValidator),
)

/**
 * @see {@link https://datatracker.ietf.org/doc/html/rfc8414}
 */
export class OAuthAuthorizationServerMetadataResolver extends CachedGetter<
  string,
  OAuthAuthorizationServerMetadata
> {
  private readonly safeFetch: Fetch
  private readonly allowHttpIssuer: boolean

  constructor(
    cache: AuthorizationServerMetadataCache,
    options?: OAuthAuthorizationServerMetadataResolverOptions,
  ) {
    super(
      async (issuer, options) => this.fetchMetadata(issuer, options),
      swallowStoreErrors(cache, options?.onCacheError),
    )
    this.safeFetch = boundedSafeFetch(options)
    this.allowHttpIssuer = options?.allowHttpIssuer === true
  }

  async get(
    input: URL | string,
    options?: GetCachedOptions,
  ): Promise<OAuthAuthorizationServerMetadata> {
    const issuer = oauthIssuerIdentifierSchema.parse(String(input))
    if (!this.allowHttpIssuer && issuer.startsWith('http:')) {
      throw new TypeError(
        'Unsecure issuer URL protocol only allowed in development and test environments',
      )
    }
    return super.get(issuer, options)
  }

  private async fetchMetadata(
    issuer: string,
    options?: GetCachedOptions,
  ): Promise<OAuthAuthorizationServerMetadata> {
    const url = new URL(`/.well-known/oauth-authorization-server`, issuer)

    const metadata = await this.safeFetch
      .call(null, url, {
        headers: { accept: 'application/json' },
        cache: options?.noCache ? 'no-cache' : undefined,
        signal: options?.signal,
        redirect: 'error', // response must be 200 OK
      })
      .then(oauthAuthorizationServerResponseProcessor)

    // Validate the issuer (MIX-UP attacks)
    // https://datatracker.ietf.org/doc/html/draft-ietf-oauth-security-topics#name-mix-up-attacks
    // https://datatracker.ietf.org/doc/html/rfc8414#section-2
    if (metadata.issuer !== issuer) {
      throw new TypeError(`Invalid issuer ${metadata.issuer}`)
    }

    // ATPROTO requires client_id_metadata_document
    // https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/
    if (metadata.client_id_metadata_document_supported !== true) {
      throw new TypeError(
        `Authorization server "${issuer}" does not support client_id_metadata_document`,
      )
    }

    return metadata
  }
}
