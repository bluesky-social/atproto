import type { UriString } from '@atproto/lex-schema'
import { place } from '../../../lexicons/index.js'

/**
 * Whether a stored record is usable for URL validation. Non-strict matching
 * keeps an invalid optional thumbnail from deciding URL eligibility.
 */
export function isPlaceStreamLivestreamForUrl(
  record: unknown,
): record is place.stream.livestream.Main {
  return place.stream.livestream.$matches(record, { strict: false })
}

/** Prefer the viewer-facing canonical URL over the stream replication hint. */
export function getPlaceStreamLivestreamUrl(
  record: Pick<place.stream.livestream.Main, 'canonicalUrl' | 'url'>,
): UriString | undefined {
  for (const value of [record.canonicalUrl, record.url]) {
    if (!value) continue
    try {
      const url = new URL(value)
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        return url.href as UriString
      }
    } catch {
      continue
    }
  }
}

/** Match a stream's viewer URL by origin and path-segment prefix, not raw text. */
export function validatePlaceStreamLivestreamUrl(
  record: place.stream.livestream.Main,
  assumedUrl: string,
): boolean {
  const recordUrl = getPlaceStreamLivestreamUrl(record)
  if (!recordUrl) return false

  let assumed: URL
  try {
    assumed = new URL(assumedUrl)
  } catch {
    return false
  }
  const canonical = new URL(recordUrl)
  const path = canonical.pathname.replace(/\/$/, '')
  return (
    assumed.origin === canonical.origin &&
    (assumed.pathname === path || assumed.pathname.startsWith(`${path}/`))
  )
}
