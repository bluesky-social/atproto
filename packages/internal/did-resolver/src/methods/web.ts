import {
  type Did,
  DidError,
  didDocumentValidator,
  didWebToUrl,
} from '@atproto/did'
import {
  type Fetch,
  type GetSafeFetchOptions,
  createTimedFetch,
  fetchJsonProcessor,
  fetchJsonZodProcessor,
  fetchMaxSizeProcessor,
  fetchOkProcessor,
  getSafeFetch,
} from '@atproto-labs/fetch'
import { pipe } from '@atproto-labs/pipe'
import type { DidMethod, ResolveDidOptions } from '../did-method.js'

/**
 * Bounds on fetching a DID document, whatever the `safeFetch` used: it may be
 * unbounded (e.g. the SSRF-only default of `NodeOAuthClient`, meant for the
 * requests sent to a PDS). A DID document lists a few keys and services, and
 * is served as a static document: 256 KiB and 10 seconds leave room to spare,
 * while bounding what a hostile host can make us wait for and buffer.
 */
export const DID_WEB_DOCUMENT_TIMEOUT = 10e3
export const DID_WEB_DOCUMENT_MAX_SIZE = 256 * 1024

const fetchSuccessHandler = pipe(
  fetchOkProcessor(),
  fetchMaxSizeProcessor(DID_WEB_DOCUMENT_MAX_SIZE),
  fetchJsonProcessor(/^application\/(did\+ld\+)?json$/),
  fetchJsonZodProcessor(didDocumentValidator),
)

export type DidWebMethodOptions = GetSafeFetchOptions & {
  /** @default true */
  allowHttp?: boolean
}

export class DidWebMethod implements DidMethod<'web'> {
  protected readonly safeFetch: Fetch
  protected readonly allowHttp: boolean

  constructor(options?: DidWebMethodOptions) {
    this.safeFetch = createTimedFetch(
      DID_WEB_DOCUMENT_TIMEOUT,
      getSafeFetch(options),
    )
    this.allowHttp = options?.allowHttp ?? true
  }

  async resolve(did: Did<'web'>, options?: ResolveDidOptions) {
    const didDocumentUrl = buildDidWebDocumentUrl(did)

    if (!this.allowHttp && didDocumentUrl.protocol === 'http:') {
      throw new DidError(
        did,
        'Resolution of "http" did:web is not allowed',
        'did-web-http-not-allowed',
      )
    }

    // Note we do not explicitly check for "localhost" here. Instead, we rely on
    // the injected 'fetch' function to handle the URL. If the URL is
    // "localhost", or resolves to a private IP address, the fetch function is
    // responsible for handling it.

    return this.safeFetch
      .call(null, didDocumentUrl, {
        redirect: 'error',
        headers: { accept: 'application/did+ld+json,application/json' },
        signal: options?.signal,
      })
      .then(fetchSuccessHandler)
  }
}

/**
 * @see {@link https://datatracker.ietf.org/doc/html/rfc8615}
 * @see {@link https://w3c-ccg.github.io/did-method-web/#create-register}
 */
export function buildDidWebDocumentUrl(did: Did<'web'>) {
  const url = didWebToUrl(did) // Will throw if the DID is invalid

  // Note: DID cannot end with an `:`, so they cannot end with a `/`. This is
  // true unless when there is no path at all, in which case the URL constructor
  // will set the pathname to `/`.

  // https://w3c-ccg.github.io/did-method-web/#read-resolve
  if (url.pathname === '/') {
    return new URL(`/.well-known/did.json`, url)
  } else {
    return new URL(`${url.pathname}/did.json`, url)
  }
}
