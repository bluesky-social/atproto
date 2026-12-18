import {
  type AtUriString,
  type UriString,
  isAtUriString,
  isDidString,
} from '@atproto/lex-schema'
import { AtUri } from '@atproto/syntax'
import type { ExternalRecords } from '../../hydration/external.js'
import { place, site, social } from '../../lexicons/index.js'
import { getPlaceStreamLivestreamUrl } from './lexicons/place-stream.js'
import { buildSocialGrainGalleryUrl } from './lexicons/social-grain.js'

const RECORD_URL_BUILDERS: ReadonlyMap<string, (uri: AtUri) => UriString> =
  new Map([[social.grain.gallery.$type, buildSocialGrainGalleryUrl]])

/**
 * Web URL for a record on the app that owns its collection, or `undefined`
 * when the collection has no builder or the URI is not a complete DID-based
 * record URI. Pure: handles are not resolved.
 */
export function buildExternalRecordUrl(
  uri: AtUriString,
): UriString | undefined {
  const parsed = new AtUri(uri)
  if (!isDidString(parsed.host) || !parsed.rkey) return
  return RECORD_URL_BUILDERS.get(parsed.collection)?.(parsed)
}

/**
 * Web URL an external record's view links to: a document's publication URL
 * (or web `site`) joined with its `path`, a publication's `url`, a gallery's
 * Grain page, or a livestream's viewer URL. A document's publication comes
 * from the latest `records`. `undefined` when no HTTP(S) URL results.
 * Non-strict matching keeps invalid optional images from deciding the URL.
 */
export function getExternalRecordUrl(
  uri: AtUriString,
  record: unknown,
  records: ExternalRecords | undefined,
): UriString | undefined {
  if (site.standard.document.$matches(record, { strict: false })) {
    const base = isAtUriString(record.site)
      ? publicationUrl(records?.get(record.site)?.record)
      : record.site
    if (!base) return
    return httpUrl(
      record.path
        ? `${base.replace(/\/$/, '')}/${record.path.replace(/^\//, '')}`
        : base,
    )
  }
  if (site.standard.publication.$matches(record, { strict: false })) {
    return httpUrl(record.url)
  }
  if (place.stream.livestream.$matches(record, { strict: false })) {
    return getPlaceStreamLivestreamUrl(record)
  }
  if (social.grain.gallery.$matches(record, { strict: false })) {
    return buildExternalRecordUrl(uri)
  }
}

function publicationUrl(record: unknown): UriString | undefined {
  return site.standard.publication.$matches(record, { strict: false })
    ? httpUrl(record.url)
    : undefined
}

/** Normalize an HTTP(S) URL, or `undefined` for anything else. */
export function httpUrl(value: string | undefined): UriString | undefined {
  if (!value) return
  try {
    const url = new URL(value)
    if (url.protocol === 'http:' || url.protocol === 'https:')
      return url.href as UriString
  } catch {
    return
  }
}
