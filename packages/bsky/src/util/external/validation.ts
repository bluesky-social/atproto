import type { NsidString } from '@atproto/lex-schema'
import { parseAtUriString } from '@atproto/syntax'
import {
  type ExternalRecord,
  genericRecordKey,
} from '../../hydration/external.js'
import type { HydrationState } from '../../hydration/hydrator.js'
import type { ItemRef } from '../../hydration/util.js'
import { type app, place, site, social } from '../../lexicons/index.js'
import { isExternalRecordUrlSafe } from './index.js'
import {
  isPlaceStreamLivestreamForUrl,
  validatePlaceStreamLivestreamUrl,
} from './lexicons/place-stream.js'
import {
  isSiteStandardSelectionValid,
  selectSiteStandardRecords,
  validateSiteStandardRecordsUrl,
} from './lexicons/site-standard.js'
import { validateSocialGrainGalleryUrl } from './lexicons/social-grain.js'

export type ExternalEmbedValidationError =
  app.bsky.embed.getEmbedExternalView.ValidationError

export type ExternalEmbedValidationResult =
  | { status: 'pass' }
  | { status: 'fail'; errors: ExternalEmbedValidationError[] }
  | { status: 'unknown' }

export type ExternalEmbedValidationInput = {
  ref: ItemRef
  url: string
  state: Pick<
    HydrationState,
    'externalRecords' | 'externalRecordsByRef' | 'webpageAssociations'
  >
  safeDomains?: readonly string[]
}

export type ExternalEmbedValidationSurface = 'compose' | 'display'

type ValidationContext = ExternalEmbedValidationInput & {
  root: ExternalRecord
}

type ValidationCheck = (
  context: ValidationContext,
) => ExternalEmbedValidationResult

type ValidationPolicy = Record<
  ExternalEmbedValidationSurface,
  readonly ValidationCheck[]
>

const passed: ExternalEmbedValidationResult = { status: 'pass' }

const validationRegistry: ReadonlyMap<NsidString, ValidationPolicy> = new Map([
  [
    site.standard.document.$type,
    {
      compose: [checkSiteStandardRecords, checkSiteStandardUrl],
      display: [
        checkSiteStandardRecords,
        checkSiteStandardUrl,
        checkWebpageAssociations,
      ],
    },
  ],
  [
    site.standard.publication.$type,
    {
      compose: [checkSiteStandardRecords, checkSiteStandardUrl],
      display: [
        checkSiteStandardRecords,
        checkSiteStandardUrl,
        checkWebpageAssociations,
      ],
    },
  ],
  [
    social.grain.gallery.$type,
    {
      compose: [checkAllowedDomain, checkSocialGrainGalleryUrl],
      display: [checkAllowedDomain, checkSocialGrainGalleryUrl],
    },
  ],
  [
    place.stream.livestream.$type,
    {
      compose: [checkAllowedDomain, checkPlaceStreamLivestreamUrl],
      display: [
        checkAllowedDomain,
        checkPlaceStreamLivestreamUrl,
        checkWebpageAssociations,
      ],
    },
  ],
])

/** Whether displaying `ref` requires webpage associations from Atlantis. */
export function requiresWebpageAssociations(ref: ItemRef): boolean {
  const parsed = parseAtUriString(ref.uri)
  return (
    parsed.success &&
    !!parsed.value.collection &&
    !!validationRegistry
      .get(parsed.value.collection)
      ?.display.includes(checkWebpageAssociations)
  )
}

/**
 * Evaluate the registered checks for a selected record and caller-supplied URL.
 * Checks are synchronous over hydrated data, including prefetched webpage
 * associations; `unknown` means required webpage associations are not yet saved.
 */
export function validateExternalEmbed({
  surface,
  ...input
}: ExternalEmbedValidationInput & {
  surface: ExternalEmbedValidationSurface
}): ExternalEmbedValidationResult {
  const parsed = parseAtUriString(input.ref.uri)
  if (!parsed.success || !parsed.value.collection || !parsed.value.rkey) {
    return failed('RecordUnavailable', 'No usable record URI was provided.')
  }
  const { uri, cid } = input.ref
  const root =
    cid === undefined
      ? input.state.externalRecords?.get(uri)
      : input.state.externalRecordsByRef?.get(genericRecordKey({ uri, cid }))
  if (!root || root.record.$type !== parsed.value.collection) {
    return failed(
      'RecordUnavailable',
      'The selected record is unavailable or has an invalid type.',
    )
  }
  const policy = validationRegistry.get(parsed.value.collection)
  if (!policy) {
    return failed(
      'UnsupportedRecordType',
      'This record type is not supported for external embed enrichment.',
    )
  }
  let unknown = false
  for (const check of policy[surface]) {
    const result = check({ ...input, root })
    if (result.status === 'fail') return result
    if (result.status === 'unknown') unknown = true
  }
  return unknown ? { status: 'unknown' } : passed
}

/** Check saved-embed eligibility without conflating it with renderability. */
export function validateExternalEmbedRecord(
  input: ExternalEmbedValidationInput,
): boolean {
  return (
    validateExternalEmbed({ ...input, surface: 'display' }).status !== 'fail'
  )
}

function failed(
  code: ExternalEmbedValidationError['code'],
  message: string,
): ExternalEmbedValidationResult {
  return { status: 'fail', errors: [{ code, message }] }
}

function checkSiteStandardRecords({
  ref,
  state,
}: ValidationContext): ExternalEmbedValidationResult {
  return isSiteStandardSelectionValid(selectSiteStandardRecords(ref, state))
    ? passed
    : failed(
        'RecordUnavailable',
        'The record or its referenced publication is unavailable or invalid.',
      )
}

function checkSiteStandardUrl({
  ref,
  state,
  url,
}: ValidationContext): ExternalEmbedValidationResult {
  const { document, publication } = selectSiteStandardRecords(ref, state)
  return validateSiteStandardRecordsUrl(document, publication, url)
    ? passed
    : failed(
        'UrlMismatch',
        'The supplied URL does not match the record’s declared website and path.',
      )
}

function checkAllowedDomain({
  url,
  safeDomains = [],
}: ValidationContext): ExternalEmbedValidationResult {
  return isExternalRecordUrlSafe(url, safeDomains)
    ? passed
    : failed(
        'UntrustedDestination',
        'The supplied URL is not permitted by the external record domain allowlist.',
      )
}

function checkSocialGrainGalleryUrl({
  ref,
  url,
}: ValidationContext): ExternalEmbedValidationResult {
  return validateSocialGrainGalleryUrl(ref.uri, url)
    ? passed
    : failed(
        'UrlMismatch',
        'The supplied URL does not identify this Grain gallery.',
      )
}

function checkPlaceStreamLivestreamUrl({
  root,
  url,
}: ValidationContext): ExternalEmbedValidationResult {
  if (!isPlaceStreamLivestreamForUrl(root.record)) {
    return failed(
      'RecordUnavailable',
      'The selected livestream record is invalid.',
    )
  }
  return validatePlaceStreamLivestreamUrl(root.record, url)
    ? passed
    : failed(
        'UrlMismatch',
        'The supplied URL does not match the livestream’s viewer URL.',
      )
}

/**
 * Optimistic: no saved observation is unknown. A successful observation that
 * does not declare the record, including an empty list, fails.
 */
function checkWebpageAssociations({
  ref,
  url,
  state,
}: ValidationContext): ExternalEmbedValidationResult {
  const association = state.webpageAssociations?.get(url)
  if (!association?.found) return { status: 'unknown' }
  // @NOTE Exact match: handle-form or otherwise rewritten URIs do not match.
  return association.uris.includes(ref.uri)
    ? passed
    : failed(
        'WebpageAssociationMismatch',
        'The webpage does not declare this record.',
      )
}
