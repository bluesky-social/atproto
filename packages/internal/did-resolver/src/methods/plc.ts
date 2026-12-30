import { type Did, assertDidPlc, didDocumentValidator } from '@atproto/did'
import {
  type Fetch,
  createTimedFetch,
  fetchJsonProcessor,
  fetchJsonZodProcessor,
  fetchOkProcessor,
} from '@atproto-labs/fetch'
import { pipe } from '@atproto-labs/pipe'
import type { DidMethod, ResolveDidOptions } from '../did-method.js'

export const PLC_DIRECTORY_URL = 'https://plc.directory/'
const DEFAULT_TIMEOUT = 10e3

const fetchSuccessHandler = pipe(
  fetchOkProcessor(),
  fetchJsonProcessor(/^application\/(did\+ld\+)?json$/),
  fetchJsonZodProcessor(didDocumentValidator),
)

export type DidPlcMethodOptions = {
  /**
   * @default globalThis.fetch
   */
  fetch?: Fetch

  /**
   * @default 'https://plc.directory/'
   */
  plcDirectoryUrl?: string | URL

  /**
   * Timeout for the fetch requests in milliseconds.
   */
  timeout?: number
}

export class DidPlcMethod implements DidMethod<'plc'> {
  protected readonly fetch: Fetch

  public readonly plcDirectoryUrl: URL

  constructor(options?: DidPlcMethodOptions) {
    this.plcDirectoryUrl = new URL(
      options?.plcDirectoryUrl || PLC_DIRECTORY_URL,
    )
    this.fetch = createTimedFetch(
      options?.timeout ?? DEFAULT_TIMEOUT,
      options?.fetch ?? globalThis.fetch,
    )
  }

  async resolve(did: Did<'plc'>, options?: ResolveDidOptions) {
    // Although the did should start with `did:plc:` (thanks to typings), we
    // should still check if the msid is valid.
    assertDidPlc(did)

    // Should never throw
    const url = new URL(`/${encodeURIComponent(did)}`, this.plcDirectoryUrl)

    return this.fetch
      .call(null, url, {
        redirect: 'error',
        headers: { accept: 'application/did+ld+json,application/json' },
        signal: options?.signal,
      })
      .then(fetchSuccessHandler)
  }
}
