import type { NsidString } from '@atproto/lex-schema'
import { parseAtUriString } from '@atproto/syntax'
import {
  type ExternalRecord,
  genericRecordKey,
  getSiteStandardRecordsFromRefs,
} from '../../hydration/external.js'
import type { HydrationState } from '../../hydration/hydrator.js'
import type { ItemRef } from '../../hydration/util.js'
import { type app, place, site, social } from '../../lexicons/index.js'
import { isExternalRecordUrlSafe } from './index.js'
import {
  getStandardSiteRecordsForUri,
  validateStandardSiteRecordsForUrl,
} from './standard-site.js'
import { validateLivestreamForUrl } from './streamplace.js'

export type ExternalEmbedValidationError =
  app.bsky.embed.getEmbedExternalView.ValidationError

export type ExternalEmbedValidationResult =
  | { status: 'pass' }
  | { status: 'fail'; errors: ExternalEmbedValidationError[] }
  | { status: 'unknown' }

export type ExternalEmbedValidationInput = {
  ref: ItemRef
  url: string
  state: Pick<HydrationState, 'externalRecords' | 'externalRecordsByRef'>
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
      compose: [checkStandardSiteRecords, checkStandardSiteUrl],
      display: [checkStandardSiteRecords, checkStandardSiteUrl],
    },
  ],
  [
    site.standard.publication.$type,
    {
      compose: [checkStandardSiteRecords, checkStandardSiteUrl],
      display: [checkStandardSiteRecords, checkStandardSiteUrl],
    },
  ],
  [
    social.grain.gallery.$type,
    {
      compose: [checkAllowedDomain, checkGrainUrl],
      display: [checkAllowedDomain, checkGrainUrl],
    },
  ],
  [
    place.stream.livestream.$type,
    {
      compose: [checkAllowedDomain, checkLivestreamUrl],
      display: [checkAllowedDomain, checkLivestreamUrl],
    },
  ],
])

/**
 * Evaluate the registered checks for a selected record and caller-supplied URL.
 * Checks are synchronous over hydrated data; a pass is not website confirmation.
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

function standardSiteRecords({ ref, state }: ValidationContext) {
  return ref.cid === undefined
    ? getStandardSiteRecordsForUri(ref.uri, state.externalRecords)
    : getSiteStandardRecordsFromRefs(
        [{ uri: ref.uri, cid: ref.cid }],
        state.externalRecordsByRef,
        state.externalRecords,
      )
}

function checkStandardSiteRecords(
  context: ValidationContext,
): ExternalEmbedValidationResult {
  const { document, publication } = standardSiteRecords(context)
  if (
    (!document && !publication) ||
    (document &&
      document.info.record.site.startsWith('at://') &&
      document.info.record.site !== publication?.ref.uri)
  ) {
    return failed(
      'RecordUnavailable',
      'The record or its referenced publication is unavailable or invalid.',
    )
  }
  return passed
}

function checkStandardSiteUrl(
  context: ValidationContext,
): ExternalEmbedValidationResult {
  const { document, publication } = standardSiteRecords(context)
  return validateStandardSiteRecordsForUrl(document, publication, context.url)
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

function checkGrainUrl({
  ref,
  url,
}: ValidationContext): ExternalEmbedValidationResult {
  const mismatch = () =>
    failed(
      'UrlMismatch',
      'The supplied URL does not identify this Grain gallery.',
    )
  if (!isExternalRecordUrlSafe(url, ['grain.social'])) return mismatch()
  const parsed = parseAtUriString(ref.uri)
  const match = new URL(url).pathname.match(
    /^\/profile\/([^/]+)\/gallery\/([^/]+)\/?$/,
  )
  if (!parsed.success || !match || match[2] !== parsed.value.rkey) {
    return mismatch()
  }
  let profile: string
  try {
    profile = decodeURIComponent(match[1])
  } catch {
    return mismatch()
  }
  // @NOTE Handles are not resolved here; DID profile segments must match the repo.
  return !profile.startsWith('did:') || profile === parsed.value.authority
    ? passed
    : mismatch()
}

function checkLivestreamUrl({
  root,
  url,
}: ValidationContext): ExternalEmbedValidationResult {
  // @NOTE An invalid optional thumbnail must not decide URL eligibility.
  if (!place.stream.livestream.$matches(root.record, { strict: false })) {
    return failed(
      'RecordUnavailable',
      'The selected livestream record is invalid.',
    )
  }
  return validateLivestreamForUrl(root.record, url)
    ? passed
    : failed(
        'UrlMismatch',
        'The supplied URL does not match the livestream’s viewer URL.',
      )
}
