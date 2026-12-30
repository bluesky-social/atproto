import {
  type Fetch,
  type FetchContext,
  type GetSafeFetchOptions,
  createTimedFetch,
  fetchMaxSizeProcessor,
  getSafeFetch,
} from '@atproto-labs/fetch'
import { pipe } from '@atproto-labs/pipe'

/**
 * Bounds on fetching OAuth metadata, whatever the fetch used: it may be
 * unbounded (e.g. the SSRF-only default of `NodeOAuthClient`, meant for the
 * requests sent to a PDS). The metadata documents take a few KiB at most, and
 * their hosts answer them as static documents: 256 KiB and 10 seconds leave
 * room to spare, while bounding what a hostile host can make us wait for and
 * buffer.
 */
export const METADATA_TIMEOUT = 10e3
export const METADATA_MAX_SIZE = 256 * 1024

export type BoundedSafeFetchOptions<C = FetchContext> =
  GetSafeFetchOptions<C> & {
    maxSize?: number
    timeout?: number
  }

export function boundedSafeFetch<C>(
  options?: BoundedSafeFetchOptions<C>,
): Fetch<C> {
  const safeFetch = getSafeFetch(options)
  return pipe(
    createTimedFetch(options?.timeout ?? METADATA_TIMEOUT, safeFetch),
    fetchMaxSizeProcessor(options?.maxSize ?? METADATA_MAX_SIZE),
  )
}
