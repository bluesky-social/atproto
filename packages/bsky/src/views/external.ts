import { MINUTE } from '@atproto/common'
import {
  getBlobCidString,
  isPlainObject,
  isTypedBlobRef,
} from '@atproto/lex-data'
import {
  type $Typed,
  type AtUriString,
  type DidString,
  type NsidString,
  type UriString,
  isAtUriString,
  isDidString,
} from '@atproto/lex-schema'
import { AtUri, normalizeDatetimeAlways } from '@atproto/syntax'
import { type ExternalRecord, genericRecordKey } from '../hydration/external.js'
import type { HydrationState } from '../hydration/hydrator.js'
import { app, com, place, site, social } from '../lexicons/index.js'
import { getPlaceStreamLivestreamUrl } from '../util/external/lexicons/place-stream.js'
import { estimateSiteStandardReadingTimeMinutes } from '../util/external/lexicons/site-standard.js'
import { getRecordProviderId } from '../util/external/provider.js'
import { buildExternalRecordUrl } from '../util/external/record-url.js'
import { uriToDid } from '../util/uris.js'
import type { Views } from './index.js'
import type {
  ExternalRecordView,
  Label,
  ProfileViewBasic,
  ProfileViewDetailed,
} from './types.js'

export const LIVESTREAM_HEARTBEAT_WINDOW_MS = 2 * MINUTE

/**
 * Live means a heartbeat within the window and no `endedAt` at or before now.
 * Without any heartbeat yet, a stream created within the window counts as live.
 */
export function isLivestreamLive(
  record: place.stream.livestream.Main,
  now: number,
): boolean {
  const endedAt = record.endedAt ? Date.parse(record.endedAt) : NaN
  return (
    isFreshHeartbeat(record.lastSeenAt ?? record.createdAt, now) &&
    !(endedAt <= now)
  )
}

function isFreshHeartbeat(at: string | undefined, now: number): boolean {
  const heartbeat = at ? Date.parse(at) : NaN
  // @NOTE The window applies on both sides of now to tolerate clock skew, so
  // a future heartbeat counts as live for at most twice the window.
  return Math.abs(now - heartbeat) < LIVESTREAM_HEARTBEAT_WINDOW_MS
}

/**
 * Build a modality view from validated, available records in hydration state.
 * With `cid`, the root comes from the exact version in `externalRecordsByRef`
 * (never falling back to latest); everything else stays URI-based.
 */
export function externalRecordView(
  views: Views,
  uri: AtUriString,
  state: HydrationState,
  now: number,
  cid?: string,
): $Typed<ExternalRecordView> | undefined {
  return externalRecordViewOrRefs(views, uri, state, now, false, cid)
}

/** Resolve renderable view dependencies without constructing presentation fields. */
export function externalRecordViewRefs(
  views: Views,
  uri: AtUriString,
  state: HydrationState,
): AtUriString[] | undefined {
  return externalRecordViewOrRefs(views, uri, state, 0, true)
}

function externalRecordViewOrRefs(
  views: Views,
  uri: AtUriString,
  state: HydrationState,
  now: number,
  refsOnly: false,
  cid?: string,
): $Typed<ExternalRecordView> | undefined
function externalRecordViewOrRefs(
  views: Views,
  uri: AtUriString,
  state: HydrationState,
  now: number,
  refsOnly: true,
): AtUriString[] | undefined
function externalRecordViewOrRefs(
  views: Views,
  uri: AtUriString,
  state: HydrationState,
  now: number,
  refsOnly: boolean,
  cid?: string,
): $Typed<ExternalRecordView> | AtUriString[] | undefined {
  const info =
    cid === undefined
      ? state.externalRecords?.get(uri)
      : state.externalRecordsByRef?.get(genericRecordKey({ uri, cid }))
  if (!isRecordAvailable(info, uri, state, views)) return
  const { record } = info

  const document = matchDocument(record)
  if (document) {
    let publisher:
      $Typed<app.bsky.embed.external.ViewArticlePublication> | undefined
    let base = document.site
    const refs = [uri]
    if (isAtUriString(document.site)) {
      const siteInfo = state.externalRecords?.get(document.site)
      if (!isRecordAvailable(siteInfo, document.site, state, views)) return
      const publication = publicationRecord(siteInfo)
      if (!publication) return
      base = publication.url
      if (!refsOnly) {
        publisher = publicationView(views, document.site, state, publication)
      }
      refs.push(document.site)
    }
    const url = httpUri(
      document.path
        ? `${base.replace(/\/$/, '')}/${document.path.replace(/^\//, '')}`
        : base,
    )
    if (!url || !document.title) return
    if (refsOnly) return refs
    return app.bsky.embed.external.viewArticle.$build({
      ...commonFields(views, refs, state, info),
      associatedProfiles: profilesWithBanners(views, refs, state),
      providerId: getRecordProviderId(document) ?? publisher?.providerId,
      uri: url,
      title: document.title,
      description: document.description ?? '',
      createdAt: document.publishedAt,
      updatedAt: document.updatedAt,
      image: document.coverImage
        ? views.imgUriBuilder.getPresetUri(
            'feed_thumbnail',
            uriToDid(uri),
            getBlobCidString(document.coverImage),
          )
        : undefined,
      publisher,
      readingTime: document.textContent
        ? estimateSiteStandardReadingTimeMinutes(document.textContent)
        : undefined,
      viewer: likeViewerState(views, uri, state),
      likeCount: backlinkCount(uri, site.standard.graph.recommend.$type, state),
    })
  }

  const publication = publicationRecord(info)
  if (publication) {
    if (refsOnly) return [uri]
    return publicationView(views, uri, state, publication)
  }

  if (social.grain.gallery.$matches(record)) {
    const links = (state.externalRecordBacklinks?.get(uri) ?? []).flatMap(
      (linkUri) => {
        const linkInfo = state.externalRecords?.get(linkUri)
        const link = isRecordAvailable(linkInfo, linkUri, state, views)
          ? linkInfo.record
          : undefined
        if (
          !social.grain.gallery.item.$matches(link) ||
          link.gallery !== uri ||
          uriToDid(linkUri) !== uriToDid(uri)
        ) {
          return []
        }
        return [{ uri: linkUri, record: link }]
      },
    )
    links.sort(
      (a, b) =>
        (a.record.position ?? 0) - (b.record.position ?? 0) ||
        compareStrings(a.uri, b.uri),
    )

    const refs = [uri]
    const seenPhotos = new Set<AtUriString>()
    const items: $Typed<app.bsky.embed.external.ViewGalleryImage>[] = []
    for (const link of links) {
      const photoUri = link.record.item
      if (seenPhotos.has(photoUri)) continue
      const photoInfo = state.externalRecords?.get(photoUri)
      const photo = isRecordAvailable(photoInfo, photoUri, state, views)
        ? photoInfo.record
        : undefined
      if (!social.grain.photo.$matches(photo)) continue
      seenPhotos.add(photoUri)
      refs.push(link.uri, photoUri)
      if (refsOnly) continue
      items.push(
        app.bsky.embed.external.viewGalleryImage.$build({
          thumbnail: views.imgUriBuilder.getPresetUri(
            'feed_thumbnail',
            uriToDid(photoUri),
            getBlobCidString(photo.photo),
          ),
          fullsize: views.imgUriBuilder.getPresetUri(
            'feed_fullsize',
            uriToDid(photoUri),
            getBlobCidString(photo.photo),
          ),
          alt: photo.alt,
          aspectRatio: photo.aspectRatio
            ? {
                width: photo.aspectRatio.width,
                height: photo.aspectRatio.height,
              }
            : undefined,
        }),
      )
    }
    if (refsOnly) return refs
    return app.bsky.embed.external.viewGallery.$build({
      ...commonFields(views, refs, state, info),
      providerId: getRecordProviderId(record),
      uri: buildExternalRecordUrl(uri) ?? uri,
      title: record.title,
      description: record.description ?? '',
      createdAt: record.createdAt,
      items,
      photoCount: backlinkCount(uri, social.grain.gallery.item.$type, state),
      viewer: likeViewerState(views, uri, state),
      likeCount: backlinkCount(uri, social.grain.favorite.$type, state),
    })
  }

  const livestream = matchLivestream(record)
  if (livestream) {
    if (refsOnly) return [uri]
    return app.bsky.embed.external.viewLivestream.$build({
      ...commonFields(views, [uri], state, info),
      providerId: getRecordProviderId(livestream),
      uri: getPlaceStreamLivestreamUrl(livestream) ?? uri,
      title: livestream.title,
      description: '',
      createdAt: livestream.createdAt,
      image: livestream.thumb
        ? views.imgUriBuilder.getPresetUri(
            'feed_thumbnail',
            uriToDid(uri),
            getBlobCidString(livestream.thumb),
          )
        : undefined,
      active: isLivestreamLive(livestream, now),
      startedAt: livestream.createdAt,
      endedAt: livestream.endedAt,
      lastSeenAt: livestream.lastSeenAt,
    })
  }
}

// Use these, not strict `$matches`, for records with an optional image blob.
export const matchDocument = (record: unknown) =>
  matchIgnoringImageSize(site.standard.document, record, 'coverImage')
export const matchPublication = (record: unknown) =>
  matchIgnoringImageSize(site.standard.publication, record, 'icon')
export const matchLivestream = (record: unknown) =>
  matchIgnoringImageSize(place.stream.livestream, record, 'thumb')

/**
 * Strict `$ifMatches`, except for the record's optional `image` blob. An image
 * over the Lexicon's `maxSize` is kept: the image proxy resizes it anyway, and
 * publishers do write oversized images. An image that is invalid in any other
 * way (wrong MIME type, malformed ref) is omitted rather than dropping the
 * whole view. Every other field is still validated strictly.
 */
function matchIgnoringImageSize<T>(
  schema: { $ifMatches(input: unknown): T | undefined },
  record: unknown,
  image: string,
): T | undefined {
  const match = schema.$ifMatches(record)
  if (match || !isPlainObject(record) || record[image] === undefined) {
    return match
  }
  const withoutImage = { ...record }
  delete withoutImage[image]
  const rest = schema.$ifMatches(withoutImage)
  if (!rest) return
  const blob = record[image]
  // Every image field using this accepts exactly `image/*`.
  if (!isTypedBlobRef(blob) || !blob.mimeType.startsWith('image/')) return rest
  return { ...rest, [image]: blob }
}

function likeViewerState(
  views: Views,
  uri: AtUriString,
  state: HydrationState,
) {
  const like = state.ctx?.viewer
    ? state.externalRecordLikes?.get(uri)
    : undefined
  // @NOTE Viewer presence confirms the own-like lookup succeeded, even with social proof.
  if (like == null) return
  const known = views.externalKnownInteractors(uri, state)
  return {
    like: like || undefined,
    ...(known && { knownLikers: known.actors, knownLikerCount: known.count }),
  }
}

function publicationView(
  views: Views,
  uri: AtUriString,
  state: HydrationState,
  publication: NonNullable<ReturnType<typeof publicationRecord>>,
): $Typed<app.bsky.embed.external.ViewArticlePublication> {
  const { record, url, info } = publication
  // @NOTE Unknown subscription outcomes omit the viewer state rather than guess.
  const subscription = state.ctx?.viewer
    ? state.externalPublicationSubscriptions?.get(uri)
    : undefined
  const known = views.externalKnownInteractors(uri, state)
  return app.bsky.embed.external.viewArticlePublication.$build({
    ...commonFields(views, [uri], state, info),
    associatedProfiles: profilesWithBanners(views, [uri], state),
    providerId: getRecordProviderId(record),
    uri: url,
    title: record.name,
    description: record.description ?? '',
    logo: record.icon
      ? views.imgUriBuilder.getPresetUri(
          'avatar',
          uriToDid(uri),
          getBlobCidString(record.icon),
        )
      : undefined,
    theme: record.basicTheme
      ? app.bsky.embed.external.viewArticlePublicationTheme.$build({
          background: hexColor(record.basicTheme.background),
          foreground: hexColor(record.basicTheme.foreground),
          accent: hexColor(record.basicTheme.accent),
          accentForeground: hexColor(record.basicTheme.accentForeground),
        })
      : undefined,
    subscriptionCount: backlinkCount(
      uri,
      site.standard.graph.subscription.$type,
      state,
    ),
    subscribers: subscriberProfiles(views, uri, state),
    viewer:
      subscription == null
        ? undefined
        : {
            subscription: subscription || undefined,
            ...(known && {
              knownSubscribers: known.actors,
              knownSubscriberCount: known.count,
            }),
          },
  })
}

function publicationRecord(info: ExternalRecord) {
  const record = matchPublication(info.record)
  if (!record) return
  const url = httpUri(record.url)
  if (!url || !record.name) return
  return { record, url, info }
}

/** Whether a selected record passes shared block, review, and takedown checks. */
export function isRecordAvailable(
  info: ExternalRecord | null | undefined,
  uri: AtUriString,
  state: HydrationState,
  views: Views,
): info is ExternalRecord {
  if (!info) return false
  const parsed = new AtUri(uri)
  if (!isDidString(parsed.host) || parsed.collection !== info.record.$type)
    return false
  // @NOTE Actor hydration nulls unavailable accounts (missing and tombstoned
  // ones even with includeTakedowns). Absent entries just weren't hydrated.
  if (state.actors?.get(parsed.host) === null) return false
  if (views.viewerBlockExists(parsed.host, state)) return false
  if (!views.viewerSeesNeedsReview({ uri }, state)) return false
  if (
    !state.ctx?.includeTakedowns &&
    (info.takedownRef ||
      state.labels?.get(uri)?.isTakendown ||
      views.actorIsNoHosted(parsed.host, state))
  ) {
    return false
  }
  return true
}

/** `root` is the selected record for `uris[0]`; the rest come from latest. */
function commonFields(
  views: Views,
  uris: AtUriString[],
  state: HydrationState,
  root: ExternalRecord,
) {
  const infoOf = (uri: AtUriString) =>
    uri === uris[0] ? root : state.externalRecords!.get(uri)!
  const refs = [...new Set(uris)]
  const dids = refDids(refs)
  return {
    associatedRefs: refs.map((uri) =>
      com.atproto.repo.strongRef.$build({
        uri,
        cid: infoOf(uri).cid,
      }),
    ),
    associatedProfiles: dids.flatMap((did) => {
      const profile = views.profileBasic(did, state)
      return profile ? [profile] : []
    }),
    labels: refs.flatMap((uri) => recordLabels(uri, infoOf(uri), state)),
  }
}

function refDids(uris: AtUriString[]): DidString[] {
  return [...new Set(uris.map(uriToDid))]
}

/**
 * `profileViewDetailed`s built from basic profile hydration only, for the
 * banner. Fields that need further lookups (counts, links, joined-via starter
 * pack) are omitted rather than defaulted, so they never read as real zeros.
 */
function profilesWithBanners(
  views: Views,
  uris: AtUriString[],
  state: HydrationState,
): ProfileViewDetailed[] {
  return refDids(uris).flatMap((did) => {
    const profile = views.profile(did, state)
    if (!profile) return []
    const banner = state.actors?.get(did)?.profile?.banner
    return [
      {
        ...profile,
        banner: banner
          ? views.imgUriBuilder.getPresetUri(
              'banner',
              did,
              getBlobCidString(banner),
            )
          : undefined,
      },
    ]
  })
}

function recordLabels(
  uri: AtUriString,
  info: ExternalRecord,
  state: HydrationState,
): Label[] {
  const labels = state.labels?.getBySubject(uri) ?? []
  const selfLabels = info.record.labels
  if (!com.atproto.label.defs.selfLabels.$matches(selfLabels)) return labels
  const createdAt = info.record.createdAt ?? info.record.publishedAt
  const cts =
    typeof createdAt === 'string'
      ? normalizeDatetimeAlways(createdAt)
      : '1970-01-01T00:00:00.000Z'
  return [
    ...labels,
    ...selfLabels.values.map(({ val }) => ({
      src: uriToDid(uri),
      uri,
      cid: info.cid,
      val,
      cts,
    })),
  ]
}

function backlinkCount(
  uri: AtUriString,
  collection: NsidString,
  state: HydrationState,
): number | undefined {
  const counts = state.externalRecordBacklinkCounts?.get(uri)
  if (!counts) return
  const count = counts[collection] ?? 0
  return Number.isSafeInteger(count) && count >= 0 ? count : undefined
}

function subscriberProfiles(
  views: Views,
  uri: AtUriString,
  state: HydrationState,
): ProfileViewBasic[] | undefined {
  const backlinks = state.externalRecordBacklinks?.get(uri)
  if (!backlinks) return
  const dids = new Set<DidString>()
  for (const backlink of backlinks) {
    const info = state.externalRecords?.get(backlink)
    const record = isRecordAvailable(info, backlink, state, views)
      ? info.record
      : undefined
    if (
      site.standard.graph.subscription.$matches(record) &&
      record.publication === uri
    ) {
      dids.add(uriToDid(backlink))
    }
  }
  const profiles: ProfileViewBasic[] = []
  for (const did of [...dids].sort(compareStrings)) {
    const profile = views.profileBasic(did, state)
    if (profile) profiles.push(profile)
    if (profiles.length === 3) break
  }
  return profiles
}

function hexColor(
  color: site.standard.theme.basic.Main['background'],
): string | undefined {
  if (site.standard.theme.color.rgb.$matches(color)) {
    return `#${[color.r, color.g, color.b].map(hexByte).join('')}`
  }
}

function hexByte(value: number): string {
  return value.toString(16).padStart(2, '0')
}

function httpUri(value: string | undefined): UriString | undefined {
  if (!value) return
  try {
    const url = new URL(value)
    if (url.protocol === 'http:' || url.protocol === 'https:')
      return url.href as UriString
  } catch {
    return
  }
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}
