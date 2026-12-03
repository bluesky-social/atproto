import type { LexMap, TypedLexMap } from '@atproto/lex-data'
import type { AtUriString } from '@atproto/lex-schema'
import { parseAtUriString } from '@atproto/syntax'
import type { ExternalRecord } from '../../hydration/external.js'
import type { HydrationState } from '../../hydration/hydrator.js'
import { com, site, social } from '../../lexicons/index.js'
import { isRecordAvailable } from '../../views/external.js'
import type { Views } from '../../views/index.js'
import { recordUriOf, uriToDid } from '../uris.js'

type StrongRef = com.atproto.repo.strongRef.Main

/**
 * Persist the canonical record plus its available content dependencies:
 * document → publication; gallery → same-owner membership items and their photos.
 * Other collections persist only the canonical record, without dependencies.
 * `canonicalInfo` selects an exact root without falling back to latest;
 * dependencies always use latest records. Refs and records stay index-aligned.
 */
export function collectAssociations(
  canonicalUri: AtUriString,
  state: HydrationState,
  views: Views,
  canonicalInfo?: ExternalRecord | null,
): { associatedRefs: StrongRef[]; associatedRecords: LexMap[] } {
  const associatedRefs: StrongRef[] = []
  const associatedRecords: LexMap[] = []
  const root =
    canonicalInfo === undefined
      ? state.externalRecords?.get(canonicalUri)
      : canonicalInfo
  if (!root) return { associatedRefs, associatedRecords }

  // @NOTE Shared batch state can contain unrelated roots and dependencies.
  // Follow only this selected version's content links, not whole collections.
  const records = new Map<AtUriString, ExternalRecord>([[canonicalUri, root]])
  const add = (uri: AtUriString) => {
    const info = state.externalRecords?.get(uri)
    if (isRecordAvailable(info, uri, state, views)) records.set(uri, info)
  }
  const parsed = parseAtUriString(canonicalUri)
  const collection = parsed.success ? parsed.value.collection : undefined
  if (
    collection === site.standard.document.$type &&
    site.standard.document.$matches(root.record, { strict: false })
  ) {
    const publication = recordUriOf(
      root.record.site,
      site.standard.publication.$type,
    )
    if (publication) add(publication)
  } else if (
    collection === social.grain.gallery.$type &&
    social.grain.gallery.$matches(root.record, { strict: false })
  ) {
    for (const itemUri of state.externalRecordBacklinks?.get(canonicalUri) ??
      []) {
      const item = state.externalRecords?.get(itemUri)
      if (
        !isRecordAvailable(item, itemUri, state, views) ||
        !social.grain.gallery.item.$matches(item.record, { strict: false }) ||
        item.record.gallery !== canonicalUri ||
        uriToDid(itemUri) !== uriToDid(canonicalUri)
      ) {
        continue
      }
      records.set(itemUri, item)
      const photo = recordUriOf(item.record.item, social.grain.photo.$type)
      if (photo) add(photo)
    }
  }
  for (const [uri, info] of records) {
    associatedRefs.push(
      com.atproto.repo.strongRef.$build({ uri, cid: info.cid }),
    )
    associatedRecords.push(info.record as TypedLexMap)
  }
  return { associatedRefs, associatedRecords }
}
