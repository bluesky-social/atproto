import {
  type OAuthProtectedResourceMetadata,
  oauthProtectedResourceMetadataSchema,
} from '@atproto/oauth-types'
import {
  type Fetch,
  cancelBody,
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

export type { GetCachedOptions, OAuthProtectedResourceMetadata }

export type ProtectedResourceMetadataCache = SimpleStore<
  string,
  OAuthProtectedResourceMetadata | null
>

export type OAuthProtectedResourceMetadataResolverOptions =
  BoundedSafeFetchOptions & {
    allowHttpResource?: boolean

    /**
     * Called when the metadata cache throws. The cache is best-effort: failures
     * are logged (by default) and degrade to a cache miss + refetch, rather than
     * being propagated.
     */
    onCacheError?: StoreErrorHandler<string>
  }

const oauthProtectedResourceResponseProcessor = pipe(
  // https://www.rfc-editor.org/rfc/rfc9728.html#section-3.2
  fetchOkProcessor({ statusCodes: [200] }),
  fetchJsonProcessor('application/json', true),
  fetchJsonValidatorProcessor(oauthProtectedResourceMetadataSchema),
)

/**
 * @see {@link https://www.rfc-editor.org/rfc/rfc9728.html}
 */
export class OAuthProtectedResourceMetadataResolver extends CachedGetter<
  string,
  OAuthProtectedResourceMetadata | null
> {
  private readonly safeFetch: Fetch
  private readonly allowHttpResource: boolean

  constructor(
    cache: ProtectedResourceMetadataCache,
    options?: OAuthProtectedResourceMetadataResolverOptions,
  ) {
    super(
      async (origin, options) => this.fetchMetadata(origin, options),
      swallowStoreErrors(cache, options?.onCacheError),
    )

    this.safeFetch = boundedSafeFetch(options)
    this.allowHttpResource = options?.allowHttpResource === true
  }

  async get(
    resource: string | URL,
    options?: GetCachedOptions,
  ): Promise<OAuthProtectedResourceMetadata | null> {
    const { protocol, origin } = new URL(resource)

    if (protocol !== 'https:' && protocol !== 'http:') {
      throw new TypeError(
        `Invalid protected resource metadata URL protocol: ${protocol}`,
      )
    }

    if (protocol === 'http:' && !this.allowHttpResource) {
      throw new TypeError(
        `Unsecure resource metadata URL (${protocol}) only allowed in development and test environments`,
      )
    }

    return super.get(origin, options)
  }

  private async fetchMetadata(
    origin: string,
    options?: GetCachedOptions,
  ): Promise<OAuthProtectedResourceMetadata | null> {
    const url = new URL(`/.well-known/oauth-protected-resource`, origin)

    const response = await this.safeFetch.call(null, url, {
      signal: options?.signal,
      headers: { accept: 'application/json' },
      cache: options?.noCache ? 'no-cache' : undefined,
      redirect: 'error', // response must be 200 OK
    })

    // Positively not found (404) means the resource metadata does not exist
    if (response.status === 404) {
      await cancelBody(response, 'log')
      return null
    }

    const metadata = await oauthProtectedResourceResponseProcessor(response)

    // https://www.rfc-editor.org/rfc/rfc9728.html#section-3.3
    if (metadata.resource !== origin) {
      throw new TypeError(`Invalid issuer ${metadata.resource}`)
    }

    return metadata
  }
}
