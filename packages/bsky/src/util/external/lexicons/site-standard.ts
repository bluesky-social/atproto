import type { AtUriString, InferInput, RecordSchema } from '@atproto/lex-schema'
import { parseAtUriString } from '@atproto/syntax'
import {
  type AssociatedSiteStandardRecord,
  type ExternalRecord,
  type ExternalRecords,
  type SiteStandardDocument,
  type SiteStandardPublication,
  getSiteStandardRecordsFromRefs,
} from '../../../hydration/external.js'
import type { HydrationState } from '../../../hydration/hydrator.js'
import type { ItemRef, RecordInfo } from '../../../hydration/util.js'
import { site } from '../../../lexicons/index.js'

/**
 * Parse `url` as HTTP(S) and reduce it to a canonical
 * `protocol://host/path` string for URL matching: lowercases host,
 * strips a trailing slash from the path, and drops query/fragment. Returns
 * `null` when the input isn't a valid HTTP(S) URL.
 */
const canonicalizeHttpUrl = (url: string): string | null => {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  const path = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/$/, '')
  return `${parsed.protocol}//${parsed.host}${path}`
}

/**
 * Append `path` to `base` with exactly one slash between, or return `base`
 * unchanged when `path` is empty. Unlike `new URL(path, base)`, a leading
 * slash on `path` does NOT swallow `base`'s pathname — so
 * `joinPath('https://x.com/blog', '/foo')` is `https://x.com/blog/foo`,
 * not `https://x.com/foo`.
 */
const joinPath = (base: string, path: string): string => {
  if (!path) return base
  const baseTrimmed = base.endsWith('/') ? base.slice(0, -1) : base
  const pathTrimmed = path.startsWith('/') ? path.slice(1) : path
  return `${baseTrimmed}/${pathTrimmed}`
}

/** Match canonical URLs on the same origin at a path-segment boundary. */
const canonicalUrlMatchesAssumed = (
  canonicalRecordUrl: string,
  canonicalAssumedUrl: string,
): boolean =>
  canonicalRecordUrl === canonicalAssumedUrl ||
  canonicalAssumedUrl.startsWith(`${canonicalRecordUrl}/`)

/**
 * Check normalized URL eligibility; this does not check webpage associations.
 * Document URLs append their path to the publication URL or web-URL site.
 * Matching requires the same origin and a path-segment prefix; query and
 * fragment differences do not affect eligibility. Callers validate the
 * document/publication relationship separately.
 */
export const validateSiteStandardUrl = (
  document:
    | {
        ref: { uri: string }
        info: { record: { site: string; path?: string } }
      }
    | undefined,
  publication:
    { ref: { uri: string }; info: { record: { url: string } } } | undefined,
  assumedUrl: string,
): boolean => {
  const canonicalAssumed = canonicalizeHttpUrl(assumedUrl)
  if (canonicalAssumed === null) return false

  if (document && publication) {
    const joined = canonicalizeHttpUrl(
      joinPath(publication.info.record.url, document.info.record.path ?? ''),
    )
    return (
      joined !== null && canonicalUrlMatchesAssumed(joined, canonicalAssumed)
    )
  }
  if (document) {
    const joined = canonicalizeHttpUrl(
      joinPath(document.info.record.site, document.info.record.path ?? ''),
    )
    return (
      joined !== null && canonicalUrlMatchesAssumed(joined, canonicalAssumed)
    )
  }
  if (publication) {
    const canonical = canonicalizeHttpUrl(publication.info.record.url)
    return (
      canonical !== null &&
      canonicalUrlMatchesAssumed(canonical, canonicalAssumed)
    )
  }
  return true
}

export type SiteStandardRecordSelection = {
  document?: AssociatedSiteStandardRecord<SiteStandardDocument>
  publication?: AssociatedSiteStandardRecord<SiteStandardPublication>
}

const matchStoredRecord = <TSchema extends RecordSchema>(
  schema: TSchema,
  uri: AtUriString,
  info: ExternalRecord | null | undefined,
): AssociatedSiteStandardRecord<RecordInfo<InferInput<TSchema>>> | undefined =>
  info && schema.$matches(info.record, { strict: false })
    ? { ref: { uri, cid: info.cid }, info: { ...info, record: info.record } }
    : undefined

/**
 * Select the Standard.site records backing `canonicalUri` from in-memory
 * hydrated `records`: the canonical record itself and, for a document whose
 * `site` is a publication AT-URI, that publication. Stored bodies are checked
 * against the Lexicon without parsing or defaulting. Nothing is fetched, and a
 * missing or invalid referenced publication leaves that slot empty while the
 * document stays selected.
 */
export const getSiteStandardRecordsForUri = (
  canonicalUri: AtUriString,
  records: ExternalRecords | undefined,
): SiteStandardRecordSelection => {
  const parsed = parseAtUriString(canonicalUri)
  if (!parsed.success) return {}
  const info = records?.get(canonicalUri)

  switch (parsed.value.collection) {
    case site.standard.publication.$type: {
      const publication = matchStoredRecord(
        site.standard.publication.main,
        canonicalUri,
        info,
      )
      return publication ? { publication } : {}
    }
    case site.standard.document.$type: {
      const document = matchStoredRecord(
        site.standard.document.main,
        canonicalUri,
        info,
      )
      if (!document) return {}
      const publicationUri = publicationUriOf(document.info.record.site)
      if (!publicationUri) return { document }
      const publication = matchStoredRecord(
        site.standard.publication.main,
        publicationUri,
        records?.get(publicationUri),
      )
      return publication ? { document, publication } : { document }
    }
    default:
      return {}
  }
}

const publicationUriOf = (value: string): AtUriString | undefined => {
  const parsed = parseAtUriString(value)
  return parsed.success &&
    parsed.value.collection === site.standard.publication.$type
    ? (value as AtUriString)
    : undefined
}

/**
 * Select the latest or exact CID-pinned Standard.site records for `ref`.
 * Pinned roots never fall back to latest; a document's publication is latest.
 */
export function selectSiteStandardRecords(
  ref: ItemRef,
  state: Pick<HydrationState, 'externalRecords' | 'externalRecordsByRef'>,
): SiteStandardRecordSelection {
  return ref.cid === undefined
    ? getSiteStandardRecordsForUri(ref.uri, state.externalRecords)
    : getSiteStandardRecordsFromRefs(
        [{ uri: ref.uri, cid: ref.cid }],
        state.externalRecordsByRef,
        state.externalRecords,
      )
}

/**
 * Whether the selection is a standalone publication, a web-URL document, or a
 * document paired with exactly the publication AT-URI named by its `site`.
 */
export function isSiteStandardSelectionValid({
  document,
  publication,
}: SiteStandardRecordSelection): boolean {
  if (!document) return publication !== undefined
  const documentSite = document.info.record.site
  return parseAtUriString(documentSite).success
    ? documentSite === publication?.ref.uri
    : publication === undefined
}

/**
 * Whether a valid selection backs `assumedUrl`. URL comparison is
 * `validateSiteStandardUrl`; renderability (e.g. empty titles) is not considered.
 */
export function validateSiteStandardRecordsUrl(
  document: AssociatedSiteStandardRecord<SiteStandardDocument> | undefined,
  publication:
    AssociatedSiteStandardRecord<SiteStandardPublication> | undefined,
  assumedUrl: string,
): boolean {
  return (
    isSiteStandardSelectionValid({ document, publication }) &&
    validateSiteStandardUrl(document, publication, assumedUrl)
  )
}

const WORDS_PER_MINUTE = 200

/**
 * Estimate reading time in minutes from a plaintext document body. Returns
 * `undefined` when the input has no countable words. Uses a coarse
 * `WORDS_PER_MINUTE` heuristic; swap in a more accurate library here if
 * needed (e.g. `reading-time`).
 */
export const estimateSiteStandardReadingTimeMinutes = (
  text: string,
): number | undefined => {
  const words = text.trim().split(/\s+/).filter(Boolean).length
  if (!words) return undefined
  return Math.max(1, Math.ceil(words / WORDS_PER_MINUTE))
}
