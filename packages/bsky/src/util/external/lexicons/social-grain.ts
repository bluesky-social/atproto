import type { AtUriString, UriString } from '@atproto/lex-schema'
import { parseAtUriString } from '@atproto/syntax'
import { isExternalRecordUrlSafe } from '../index.js'

/** Grain web URL for a gallery repo and record key. */
export function buildSocialGrainGalleryUrl({
  host,
  rkey,
}: {
  host: string
  rkey: string
}): UriString {
  return `https://grain.social/profile/${host}/gallery/${rkey}` as UriString
}

/**
 * Whether `url` is the Grain page for this gallery. DID profile segments must
 * match the repo; handles are not resolved.
 */
export function validateSocialGrainGalleryUrl(
  uri: AtUriString,
  url: string,
): boolean {
  if (!isExternalRecordUrlSafe(url, ['grain.social'])) return false
  const parsed = parseAtUriString(uri)
  const match = new URL(url).pathname.match(
    /^\/profile\/([^/]+)\/gallery\/([^/]+)\/?$/,
  )
  if (!parsed.success || !match || match[2] !== parsed.value.rkey) return false
  let profile: string
  try {
    profile = decodeURIComponent(match[1])
  } catch {
    return false
  }
  return !profile.startsWith('did:') || profile === parsed.value.authority
}
