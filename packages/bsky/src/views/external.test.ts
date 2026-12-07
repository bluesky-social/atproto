import { Timestamp } from '@bufbuild/protobuf'
import { createPromiseClient, createRouterTransport } from '@connectrpc/connect'
import { assert, describe, expect, it, test, vi } from 'vitest'
import { DAY, MINUTE, SECOND } from '@atproto/common'
import {
  type AtUriString,
  type DatetimeString,
  type DidString,
  type TypedLexMap,
  asDatetimeString,
  atUri,
  lexStringify,
  parseCid,
} from '@atproto/lex'
import { Gate } from '../feature-gates/gates.js'
import type { ScopedFeatureGatesClient } from '../feature-gates/index.js'
import { ActorHydrator } from '../hydration/actor.js'
import type {
  ExternalRecordBacklinkCounts,
  ExternalRecordBacklinks,
  ExternalRecords,
  ExternalRecordsByRef,
} from '../hydration/external.js'
import { genericRecordKey } from '../hydration/external.js'
import {
  HydrateCtx,
  type HydrationState,
  mergeStates,
} from '../hydration/hydrator.js'
import { Labels } from '../hydration/label.js'
import { HydrationMap } from '../hydration/util.js'
import { ImageUriBuilder } from '../image/uri.js'
import { app, com, place, site, social } from '../lexicons/index.js'
import { Service } from '../proto/bsky_connect.js'
import { ActorInfo, GetActorsResponse } from '../proto/bsky_pb.js'
import {
  LIVESTREAM_HEARTBEAT_WINDOW_MS,
  isRecordAvailable,
} from './external.js'
import { Views } from './index.js'
import type { Label } from './types.js'
import { VideoUriBuilder } from './util.js'

const did = 'did:plc:author'
const publisherDid = 'did:plc:publisher'
const docUri = atUri(did, site.standard.document.$type, 'article')
const pubUri = atUri(
  publisherDid,
  site.standard.publication.$type,
  'publication',
)
const galleryUri = atUri(did, social.grain.gallery.$type, 'gallery')
const streamUri = atUri(did, place.stream.livestream.$type, 'stream')
const createdAt = '2026-01-01T00:00:00.000Z'
const cid = 'bafyreid6c2mfvztew4wrg7ld3m4o4ssbxz4miklv7u46mko3sjqdvaxzfa'
const blob = {
  $type: 'blob' as const,
  ref: parseCid('bafkreigh2akiscaildc5tww2o3w4g5ucuzji75ltsiqg2wfswnns66cinu'),
  mimeType: 'image/jpeg',
  size: 100,
}

const views = new Views({
  imgUriBuilder: new ImageUriBuilder('https://cdn.example.com/img'),
  videoUriBuilder: new VideoUriBuilder({
    playlistUrlPattern: '',
    thumbnailUrlPattern: '',
  }),
  indexedAtEpoch: undefined,
  threadTagsBumpDown: [],
  threadTagsHide: [],
  visibilityTagHide: '',
  visibilityTagRankPrefix: '',
})

function createState() {
  return {
    externalRecords: new HydrationMap() as ExternalRecords,
    externalRecordsByRef: new HydrationMap() as ExternalRecordsByRef,
    externalRecordBacklinks: new HydrationMap() as ExternalRecordBacklinks,
    externalRecordBacklinkCounts:
      new HydrationMap() as ExternalRecordBacklinkCounts,
    actors: new HydrationMap(),
    profileViewers: new HydrationMap(),
    labels: new Labels(),
  } satisfies HydrationState
}

function addRecord(
  state: HydrationState,
  uri: AtUriString,
  record: TypedLexMap,
) {
  state.externalRecords!.set(uri, {
    record,
    cid,
    indexedAt: new Date(createdAt),
    sortedAt: new Date(createdAt),
    takedownRef: undefined,
  })
}

function addActor(state: HydrationState, did: DidString) {
  state.actors!.set(did, {
    did,
    handle: 'user.example.com',
    isLabeler: false,
    verifications: [],
    allowActivitySubscriptionsFrom: 'none',
    accountModerationTags: new Set(),
    profileModerationTags: new Set(),
  })
}

function addLabel(
  state: HydrationState,
  uri: AtUriString,
  val: string,
  isTakendown = false,
) {
  const label: Label = { src: 'did:plc:labeler', uri, val, cts: createdAt }
  state.labels!.set(uri, {
    isImpersonation: false,
    isTakendown,
    needsReview: false,
    labels: new HydrationMap([[Labels.key(label), label]]),
  })
}

function addPublication(state: HydrationState) {
  addRecord(
    state,
    pubUri,
    site.standard.publication.$build({
      name: 'A publication',
      url: 'https://example.com/blog',
      icon: blob,
      basicTheme: site.standard.theme.basic.$build({
        background: site.standard.theme.color.rgb.$build({
          r: 0,
          g: 15,
          b: 255,
        }),
        foreground: site.standard.theme.color.rgb.$build({
          r: 255,
          g: 128,
          b: 0,
        }),
        accent: site.standard.theme.color.rgb.$build({ r: 0, g: 0, b: 0 }),
        accentForeground: site.standard.theme.color.rgb.$build({
          r: 255,
          g: 255,
          b: 255,
        }),
      }),
    }),
  )
}

function addArticle(state: HydrationState, documentSite: string = pubUri) {
  addRecord(
    state,
    docUri,
    site.standard.document.$build({
      site: documentSite as site.standard.document.Main['site'],
      path: '/article',
      title: 'An article',
      publishedAt: createdAt,
      coverImage: blob,
      textContent: 'word '.repeat(201),
    }),
  )
}

function addGallery(state: HydrationState) {
  addRecord(
    state,
    galleryUri,
    social.grain.gallery.$build({ title: 'Photos', createdAt }),
  )
}

function addPhoto(
  state: HydrationState,
  rkey: string,
  position?: number,
  owner: DidString = did,
  gallery: AtUriString = galleryUri,
) {
  const photoUri = atUri(owner, social.grain.photo.$type, rkey)
  const linkUri = atUri(owner, social.grain.gallery.item.$type, rkey)
  addRecord(
    state,
    photoUri,
    social.grain.photo.$build({
      photo: blob,
      alt: rkey,
      aspectRatio: { width: 3, height: 2 },
    }),
  )
  addRecord(
    state,
    linkUri,
    social.grain.gallery.item.$build({
      gallery,
      item: photoUri,
      createdAt,
      ...(position === undefined ? {} : { position }),
    }),
  )
  state.externalRecordBacklinks!.set(galleryUri, [
    ...(state.externalRecordBacklinks!.get(galleryUri) ?? []),
    linkUri,
  ])
  return { photoUri, linkUri }
}

function assertValid(view: ReturnType<Views['externalRecordView']>) {
  assert(view)
  app.bsky.embed.getEmbedExternalView.$output.schema.validate({ data: view })
}

describe('record modality views', () => {
  it('builds an article with its publisher, refs, profiles, labels, images, and reading time', () => {
    const state = createState()
    addPublication(state)
    addArticle(state)
    addActor(state, did)
    addActor(state, publisherDid)
    addLabel(state, docUri, 'article-label')
    addLabel(state, pubUri, 'publication-label')
    state.externalRecords.get(docUri)!.record.labels =
      com.atproto.label.defs.selfLabels.$build({ values: [{ val: 'nudity' }] })
    state.externalRecordBacklinkCounts.set(docUri, {
      [site.standard.graph.recommend.$type]: 25,
    })
    state.externalRecordBacklinkCounts.set(pubUri, {
      [site.standard.graph.subscription.$type]: 50,
    })

    const view = views.externalRecordView(docUri, state)
    assert(view && app.bsky.embed.external.viewArticle.$isTypeOf(view))
    assertValid(view)
    expect(view).toMatchObject({
      uri: 'https://example.com/blog/article',
      title: 'An article',
      description: '',
      createdAt,
      readingTime: 2,
      likeCount: 25,
      image: `https://cdn.example.com/img/feed_thumbnail/plain/${did}/${blob.ref}`,
      associatedRefs: [
        { uri: docUri, cid },
        { uri: pubUri, cid },
      ],
      publisher: {
        uri: 'https://example.com/blog',
        description: '',
        logo: `https://cdn.example.com/img/avatar/plain/${publisherDid}/${blob.ref}`,
        subscriptionCount: 50,
        associatedRefs: [{ uri: pubUri, cid }],
        theme: {
          background: '#000fff',
          foreground: '#ff8000',
          accent: '#000000',
          accentForeground: '#ffffff',
        },
      },
    })
    expect(view.associatedProfiles?.map((p) => p.did)).toEqual([
      did,
      publisherDid,
    ])
    expect(view.labels?.map((l) => l.val)).toEqual([
      'article-label',
      'nudity',
      'publication-label',
    ])
    expect(view.labels?.find((l) => l.val === 'nudity')).toEqual({
      src: did,
      uri: docUri,
      cid,
      val: 'nudity',
      cts: createdAt,
    })
  })

  test.each([
    { url: 'https://pckt.blog', providerId: 'pckt.blog' },
    { url: 'https://author.pckt.blog', providerId: 'pckt.blog' },
    { url: 'https://Author.Leaflet.Pub', providerId: 'leaflet.pub' },
    { url: 'https://offprint.app/publication', providerId: 'offprint.app' },
    { url: 'https://custom.example.com', providerId: undefined },
    { url: 'https://leaflet.pub.evil.com', providerId: undefined },
    { url: 'https://notpckt.blog', providerId: undefined },
  ])('attributes Standard.site views from $url', ({ url, providerId }) => {
    const state = createState()
    addPublication(state)
    state.externalRecords.get(pubUri)!.record.url = url
    addArticle(state)

    const publication = views.externalRecordView(pubUri, state)
    assert(publication)
    assertValid(publication)
    expect(publication.providerId).toBe(providerId)

    const article = views.externalRecordView(docUri, state)
    assert(article && app.bsky.embed.external.viewArticle.$isTypeOf(article))
    assertValid(article)
    expect(article.providerId).toBe(providerId)
    expect(article.publisher?.providerId).toBe(providerId)

    addArticle(state, url)
    const looseArticle = views.externalRecordView(docUri, state)
    assert(looseArticle)
    assertValid(looseArticle)
    expect(looseArticle.providerId).toBe(providerId)
  })

  test.each([
    {
      providerId: 'pckt.blog',
      contentType: 'blog.pckt.content',
      themeType: 'blog.pckt.theme',
    },
    {
      providerId: 'leaflet.pub',
      contentType: 'pub.leaflet.content',
      themeType: 'pub.leaflet.publication#theme',
    },
    {
      providerId: 'offprint.app',
      contentType: 'app.offprint.content',
      themeType: 'app.offprint.theme',
    },
  ])(
    'attributes custom-domain records to $providerId',
    ({ providerId, contentType, themeType }) => {
      const state = createState()
      addPublication(state)
      const publicationRecord = state.externalRecords.get(pubUri)!.record
      publicationRecord.theme = { $type: themeType }
      const publication = views.externalRecordView(pubUri, state)
      assert(publication)
      assertValid(publication)
      expect(publication.providerId).toBe(providerId)

      addArticle(state)
      const inherited = views.externalRecordView(docUri, state)
      assert(
        inherited && app.bsky.embed.external.viewArticle.$isTypeOf(inherited),
      )
      assertValid(inherited)
      expect(inherited.providerId).toBe(providerId)
      expect(inherited.publisher?.providerId).toBe(providerId)

      publicationRecord.theme = { $type: 'blog.pckt.theme' }
      state.externalRecords.get(docUri)!.record.content = { $type: contentType }
      const article = views.externalRecordView(docUri, state)
      assert(article)
      assertValid(article)
      expect(article.providerId).toBe(providerId)

      addArticle(state, 'https://pckt.blog')
      state.externalRecords.get(docUri)!.record.content = { $type: contentType }
      const loose = views.externalRecordView(docUri, state)
      assert(loose)
      assertValid(loose)
      expect(loose.providerId).toBe(providerId)
    },
  )

  it('checks only the supplied record, never the latest map entry', () => {
    const state = createState()
    addGallery(state)
    const latest = state.externalRecords!.get(galleryUri)!
    expect(isRecordAvailable(latest, galleryUri, state, views)).toBe(true)
    expect(isRecordAvailable(undefined, galleryUri, state, views)).toBe(false)
    expect(isRecordAvailable(null, galleryUri, state, views)).toBe(false)
    // $type must match the URI collection
    expect(isRecordAvailable(latest, docUri, state, views)).toBe(false)
    addLabel(state, galleryUri, '!takedown', true)
    expect(isRecordAvailable(latest, galleryUri, state, views)).toBe(false)
  })

  it('builds a standalone publication without inventing timestamps or engagement', () => {
    const state = createState()
    addPublication(state)
    const view = views.externalRecordView(pubUri, state)
    assert(
      view && app.bsky.embed.external.viewArticlePublication.$isTypeOf(view),
    )
    assertValid(view)
    expect(view.createdAt).toBeUndefined()
    expect(view.subscriptionCount).toBeUndefined()
    expect(view.subscribers).toBeUndefined()
    expect(view.associatedProfiles).toEqual([])
  })

  test.each([
    {
      name: 'article',
      uri: docUri,
      collection: site.standard.graph.recommend.$type,
      add: addArticle,
    },
    {
      name: 'gallery',
      uri: galleryUri,
      collection: social.grain.favorite.$type,
      add: addGallery,
    },
  ] as const)(
    'includes the viewer-owned like URI on a $name only when authenticated and known',
    ({ uri, collection, add }) => {
      const viewerDid: DidString = 'did:plc:viewer'
      const state = {
        ...createState(),
        ctx: new HydrateCtx({
          viewer: viewerDid,
          labelers: { dids: [], redact: new Set() },
          features: {} as never,
        }),
        externalRecordLikes: new HydrationMap<
          AtUriString,
          AtUriString | false
        >(),
      }
      addPublication(state)
      add(state)
      const like = atUri(viewerDid, collection, 'like')
      const viewer = (cid?: string) => {
        const view = views.externalRecordView(uri, state, 0, cid)
        assert(
          view &&
            (app.bsky.embed.external.viewArticle.$isTypeOf(view) ||
              app.bsky.embed.external.viewGallery.$isTypeOf(view)),
        )
        assertValid(view)
        return view.viewer
      }
      const info = state.externalRecords.get(uri)!
      state.externalRecordsByRef.set(genericRecordKey({ uri, cid }), info)

      expect(viewer()).toBeUndefined()
      state.externalRecordLikes.set(uri, like)
      expect(viewer()).toEqual({ like })
      expect(viewer(cid)).toEqual({ like })
      state.externalRecordLikes.set(uri, false)
      expect(viewer()).toEqual({})
      state.externalRecordLikes.set(uri, null)
      expect(viewer()).toBeUndefined()
      state.externalRecordLikes.set(uri, like)
      state.ctx = state.ctx.copy({ viewer: null })
      expect(viewer()).toBeUndefined()
    },
  )

  test.each([
    { name: 'publication', uri: pubUri },
    { name: 'article publisher', uri: docUri },
  ])(
    'includes $name viewer state only when authenticated and known',
    ({ uri }) => {
      const viewerDid: DidString = 'did:plc:viewer'
      const state = {
        ...createState(),
        ctx: new HydrateCtx({
          viewer: viewerDid,
          labelers: { dids: [], redact: new Set() },
          features: {} as never,
        }),
        externalPublicationSubscriptions: new HydrationMap<
          AtUriString,
          AtUriString | false
        >(),
      }
      addPublication(state)
      addArticle(state)
      const subscription = atUri(
        viewerDid,
        site.standard.graph.subscription.$type,
        'sub',
      )
      const info = state.externalRecords.get(uri)!
      state.externalRecordsByRef.set(genericRecordKey({ uri, cid }), info)
      const viewer = (cid?: string) => {
        const view = views.externalRecordView(uri, state, 0, cid)
        assert(view)
        assertValid(view)
        return app.bsky.embed.external.viewArticle.$isTypeOf(view)
          ? view.publisher?.viewer
          : app.bsky.embed.external.viewArticlePublication.$isTypeOf(view)
            ? view.viewer
            : undefined
      }

      for (const version of [undefined, cid]) {
        expect(viewer(version)).toBeUndefined()
        state.externalPublicationSubscriptions.set(pubUri, subscription)
        expect(viewer(version)).toEqual({ subscription })
        state.externalPublicationSubscriptions.set(pubUri, false)
        expect(viewer(version)).toEqual({})
        state.externalPublicationSubscriptions.set(pubUri, null)
        expect(viewer(version)).toBeUndefined()
      }
      state.externalPublicationSubscriptions.set(pubUri, subscription)
      state.ctx = state.ctx.copy({ viewer: null })
      expect(viewer()).toBeUndefined()
      expect(viewer(cid)).toBeUndefined()
    },
  )

  it('builds a loose document and omits reading time for blank text', () => {
    const state = createState()
    addArticle(state, 'https://example.com/blog/')
    state.externalRecords.get(docUri)!.record.textContent = '  \n\t '
    const view = views.externalRecordView(docUri, state)
    assert(view && app.bsky.embed.external.viewArticle.$isTypeOf(view))
    assertValid(view)
    expect(view.uri).toBe('https://example.com/blog/article')
    expect(view.publisher).toBeUndefined()
    expect(view.readingTime).toBeUndefined()
    expect(view.associatedRefs).toEqual([
      com.atproto.repo.strongRef.$build({ uri: docUri, cid }),
    ])
  })

  test.each(['missing', 'invalid', 'taken-down', 'blocked'] as const)(
    'rejects an article with a %s publisher',
    (kind) => {
      const state = createState()
      addArticle(state)
      if (kind !== 'missing') addPublication(state)
      if (kind === 'invalid') state.externalRecords.get(pubUri)!.record.name = 1
      if (kind === 'taken-down') addLabel(state, pubUri, '!takedown', true)
      if (kind === 'blocked')
        state.profileViewers.set(publisherDid, {
          did: publisherDid,
          blocking: atUri(did, app.bsky.graph.block.$type, 'block'),
        })
      expect(views.externalRecordView(docUri, state)).toBeUndefined()
    },
  )

  test.each(['javascript:alert(1)', 'not a url'])(
    'rejects an unsafe article site: %s',
    (url) => {
      const state = createState()
      addArticle(state, url)
      expect(views.externalRecordView(docUri, state)).toBeUndefined()
    },
  )

  describe.each([undefined, false, true])(
    'images that fail their Lexicon constraints (compatibility=%s)',
    (enabled) => {
      const oversized = { ...blob, size: 1_000_001 }
      const notAnImage = { ...blob, mimeType: 'application/pdf' }
      const imageState = () => ({
        ...createState(),
        ctx:
          enabled === undefined
            ? undefined
            : new HydrateCtx({
                viewer: did,
                labelers: { dids: [], redact: new Set() },
                features: {
                  Gate,
                  checkGate: (gate, context) =>
                    enabled &&
                    gate === Gate.AtmosphereRecordCompatibilityEnable &&
                    context?.did === did,
                  checkGates: () => new Map(),
                },
              }),
      })

      it('gates oversized article cover images and publication icons', () => {
        const state = imageState()
        addPublication(state)
        addArticle(state)
        state.externalRecords.get(pubUri)!.record.icon = oversized
        state.externalRecords.get(docUri)!.record.coverImage = oversized
        const view = views.externalRecordView(docUri, state)
        const publication = views.externalRecordView(pubUri, state)
        if (!enabled) {
          expect(view).toBeUndefined()
          expect(publication).toBeUndefined()
          return
        }
        assert(view && app.bsky.embed.external.viewArticle.$isTypeOf(view))
        assertValid(view)
        expect(view.image).toContain(blob.ref.toString())
        expect(view.publisher?.logo).toContain(blob.ref.toString())
        assert(
          publication &&
            app.bsky.embed.external.viewArticlePublication.$isTypeOf(
              publication,
            ),
        )
        expect(publication.logo).toContain(blob.ref.toString())
      })

      it('gates omitting a cover image and icon with a non-image MIME type', () => {
        const state = imageState()
        addPublication(state)
        addArticle(state)
        state.externalRecords.get(pubUri)!.record.icon = notAnImage
        state.externalRecords.get(docUri)!.record.coverImage = notAnImage
        const view = views.externalRecordView(docUri, state)
        if (!enabled) {
          expect(view).toBeUndefined()
          return
        }
        assert(view && app.bsky.embed.external.viewArticle.$isTypeOf(view))
        assertValid(view)
        expect(view.image).toBeUndefined()
        expect(view.publisher?.title).toBe('A publication')
        expect(view.publisher?.logo).toBeUndefined()
      })

      it('gates oversized livestream thumbnails', () => {
        const state = imageState()
        addRecord(
          state,
          streamUri,
          place.stream.livestream.$build({
            title: 'A stream',
            createdAt,
            thumb: oversized,
          }),
        )
        const view = views.externalRecordView(streamUri, state)
        if (!enabled) {
          expect(view).toBeUndefined()
          return
        }
        assert(view && app.bsky.embed.external.viewLivestream.$isTypeOf(view))
        expect(view.image).toContain(blob.ref.toString())
      })

      it('still rejects a record that is invalid apart from its image', () => {
        const state = imageState()
        addArticle(state, 'https://example.com/blog')
        state.externalRecords.get(docUri)!.record.coverImage = oversized
        state.externalRecords.get(docUri)!.record.title = 1
        expect(views.externalRecordView(docUri, state)).toBeUndefined()
      })
    },
  )

  it('builds a gallery in position order, defaulting missing positions without mutating records', () => {
    const state = createState()
    addGallery(state)
    const second = addPhoto(state, 'second', 2)
    const first = addPhoto(state, 'first')
    const other = addPhoto(state, 'other', 0)
    Object.freeze(state.externalRecords.get(first.linkUri)!.record)
    addLabel(state, first.photoUri, 'photo-label')
    const before = [...state.externalRecordBacklinks.get(galleryUri)!]

    const view = views.externalRecordView(galleryUri, state)
    assert(view && app.bsky.embed.external.viewGallery.$isTypeOf(view))
    assertValid(view)
    expect(view.uri).toBe(`https://grain.social/profile/${did}/gallery/gallery`)
    expect(view.providerId).toBe('grain.social')
    expect(view.description).toBe('')
    expect(
      view.items
        .filter(app.bsky.embed.external.viewGalleryImage.$isTypeOf)
        .map((item) => item.alt),
    ).toEqual(['first', 'other', 'second'])
    expect(view.items[0]).toMatchObject({
      $type: app.bsky.embed.external.viewGalleryImage.$type,
      thumbnail: `https://cdn.example.com/img/feed_thumbnail/plain/${did}/${blob.ref}`,
      fullsize: `https://cdn.example.com/img/feed_fullsize/plain/${did}/${blob.ref}`,
      aspectRatio: { width: 3, height: 2 },
    })
    expect(view.associatedRefs?.map((ref) => ref.uri)).toEqual([
      galleryUri,
      first.linkUri,
      first.photoUri,
      other.linkUri,
      other.photoUri,
      second.linkUri,
      second.photoUri,
    ])
    expect(view.labels?.map((l) => l.val)).toEqual(['photo-label'])
    expect(state.externalRecords.get(first.linkUri)!.record).not.toHaveProperty(
      'position',
    )
    expect(state.externalRecordBacklinks.get(galleryUri)).toEqual(before)
  })

  test.each([
    { counts: undefined, expected: undefined },
    { counts: {}, expected: 0 },
    { counts: { [social.grain.gallery.item.$type]: 27 }, expected: 27 },
  ])(
    'uses the gallery item backlink total for photoCount: $expected',
    ({ counts, expected }) => {
      const state = createState()
      addGallery(state)
      addPhoto(state, 'preview')
      if (counts) state.externalRecordBacklinkCounts.set(galleryUri, counts)

      const view = views.externalRecordView(galleryUri, state)
      assert(view && app.bsky.embed.external.viewGallery.$isTypeOf(view))
      assertValid(view)
      expect(view.photoCount).toBe(expected)
      expect(view.items).toMatchObject([{ alt: 'preview' }])
    },
  )

  it('drops unrelated, foreign-authored, duplicate, missing, invalid, and taken-down gallery items', () => {
    const state = createState()
    addGallery(state)
    const good = addPhoto(state, 'good')
    addPhoto(state, 'foreign', 0, publisherDid)
    addPhoto(
      state,
      'unrelated',
      0,
      did,
      atUri(did, social.grain.gallery.$type, 'other'),
    )
    const missing = addPhoto(state, 'missing')
    state.externalRecords.set(missing.photoUri, null)
    const invalid = addPhoto(state, 'invalid')
    state.externalRecords.get(invalid.photoUri)!.record.alt = 123
    const takenDown = addPhoto(state, 'taken-down')
    addLabel(state, takenDown.photoUri, '!takedown', true)
    state.externalRecordBacklinks.get(galleryUri)!.push(good.linkUri)
    const view = views.externalRecordView(galleryUri, state)
    assert(view && app.bsky.embed.external.viewGallery.$isTypeOf(view))
    assertValid(view)
    expect(
      view.items
        .filter(app.bsky.embed.external.viewGalleryImage.$isTypeOf)
        .map((item) => item.alt),
    ).toEqual(['good'])
    expect(view.associatedRefs?.map((ref) => ref.uri)).toEqual([
      galleryUri,
      good.linkUri,
      good.photoUri,
    ])
  })

  it('renders gallery photos that omit alt', () => {
    const state = createState()
    addGallery(state)
    const withAlt = addPhoto(state, 'with-alt', 0)
    const withoutAlt = addPhoto(state, 'without-alt', 1)
    delete state.externalRecords.get(withoutAlt.photoUri)!.record.alt

    const view = views.externalRecordView(galleryUri, state)
    assert(view && app.bsky.embed.external.viewGallery.$isTypeOf(view))
    assertValid(view)
    const items = view.items.filter(
      app.bsky.embed.external.viewGalleryImage.$isTypeOf,
    )
    expect(items).toHaveLength(2)
    expect(items[0].alt).toBe('with-alt')
    expect(items[1].alt).toBeUndefined()
    expect(items[1]).toMatchObject({
      fullsize: `https://cdn.example.com/img/feed_fullsize/plain/${did}/${blob.ref}`,
      aspectRatio: { width: 3, height: 2 },
    })
    expect(view.associatedRefs?.map((ref) => ref.uri)).toEqual([
      galleryUri,
      withAlt.linkUri,
      withAlt.photoUri,
      withoutAlt.linkUri,
      withoutAlt.photoUri,
    ])
  })

  test.each([
    { note: 'an oversized blob', photo: { ...blob, size: 1_000_001 } },
    { note: 'a non-image blob', photo: { ...blob, mimeType: 'text/plain' } },
  ])('still drops a photo without alt but with $note', ({ photo }) => {
    const state = createState()
    addGallery(state)
    const good = addPhoto(state, 'good', 0)
    const bad = addPhoto(state, 'bad', 1)
    const record = state.externalRecords.get(bad.photoUri)!.record
    delete record.alt
    record.photo = photo

    const view = views.externalRecordView(galleryUri, state)
    assert(view && app.bsky.embed.external.viewGallery.$isTypeOf(view))
    assertValid(view)
    expect(
      view.items
        .filter(app.bsky.embed.external.viewGalleryImage.$isTypeOf)
        .map((item) => item.alt),
    ).toEqual(['good'])
    expect(view.associatedRefs?.map((ref) => ref.uri)).toEqual([
      galleryUri,
      good.linkUri,
      good.photoUri,
    ])
  })

  it('allows an empty gallery', () => {
    const state = createState()
    addGallery(state)
    const view = views.externalRecordView(galleryUri, state)
    assert(view && app.bsky.embed.external.viewGallery.$isTypeOf(view))
    assertValid(view)
    expect(view.items).toEqual([])
  })

  describe('livestream activity', () => {
    const now = Date.parse('2026-01-01T01:00:00.000Z')
    const window = LIVESTREAM_HEARTBEAT_WINDOW_MS

    function seenAgo(ms: number) {
      return asDatetimeString(new Date(now - ms).toISOString())
    }

    function streamView(fields: Partial<place.stream.livestream.Main>) {
      const state = createState()
      addRecord(
        state,
        streamUri,
        place.stream.livestream.$build({
          title: 'A stream',
          createdAt,
          canonicalUrl: 'https://stream.example.com/canonical',
          url: 'https://station.example.com/replication',
          thumb: blob,
          ...fields,
        }),
      )
      const before = lexStringify(state.externalRecords.get(streamUri)!.record)
      const view = views.externalRecordView(streamUri, state, now)
      expect(lexStringify(state.externalRecords.get(streamUri)!.record)).toBe(
        before,
      )
      return view
    }

    function activity(fields: Partial<place.stream.livestream.Main>) {
      const view = streamView(fields)
      assert(view && app.bsky.embed.external.viewLivestream.$isTypeOf(view))
      assertValid(view)
      expect(view.providerId).toBe('stream.place')
      return view.active
    }

    test.each([
      { note: 'a recent heartbeat', ago: SECOND, active: true },
      { note: 'just inside the window', ago: window - 1, active: true },
      { note: 'exactly the window', ago: window, active: false },
      { note: 'just outside the window', ago: window + 1, active: false },
      { note: 'a stale heartbeat', ago: 10 * MINUTE, active: false },
      { note: 'a slightly future heartbeat', ago: -SECOND, active: true },
      {
        note: 'a future heartbeat just inside the window',
        ago: -(window - 1),
        active: true,
      },
      {
        note: 'a future heartbeat exactly the window ahead',
        ago: -window,
        active: false,
      },
      { note: 'a far-future heartbeat', ago: -DAY, active: false },
    ])('treats $note as active: $active', ({ ago, active }) => {
      expect(activity({ lastSeenAt: seenAgo(ago) })).toBe(active)
    })

    test.each([undefined, 0, 1, 1_000_000_000])(
      'ignores a record idleTimeoutSeconds of %s',
      (idleTimeoutSeconds) => {
        expect(
          activity({ lastSeenAt: seenAgo(10 * MINUTE), idleTimeoutSeconds }),
        ).toBe(false)
        expect(
          activity({ lastSeenAt: seenAgo(MINUTE), idleTimeoutSeconds }),
        ).toBe(true)
      },
    )

    it('uses a two-minute window', () => {
      expect(window).toBe(2 * MINUTE)
    })

    it('treats an explicit endedAt as ended despite a fresh heartbeat', () => {
      const endedAt = seenAgo(30 * SECOND)
      const lastSeenAt = seenAgo(SECOND)
      const view = streamView({ lastSeenAt, endedAt })
      assert(view && app.bsky.embed.external.viewLivestream.$isTypeOf(view))
      assertValid(view)
      expect(view).toMatchObject({
        uri: 'https://stream.example.com/canonical',
        active: false,
        createdAt,
        startedAt: createdAt,
        endedAt,
        lastSeenAt,
        description: '',
        image: `https://cdn.example.com/img/feed_thumbnail/plain/${did}/${blob.ref}`,
      })
    })

    test.each([
      { note: 'recent', ago: SECOND, active: true },
      { note: 'at the window boundary', ago: window, active: false },
      { note: 'stale', ago: 10 * MINUTE, active: false },
      { note: 'slightly future', ago: -SECOND, active: true },
      { note: 'far future', ago: -DAY, active: false },
    ])(
      'uses a $note createdAt before the first heartbeat',
      ({ ago, active }) => {
        const view = streamView({ createdAt: seenAgo(ago) })
        assert(view && app.bsky.embed.external.viewLivestream.$isTypeOf(view))
        assertValid(view)
        expect(view.active).toBe(active)
        expect(view.lastSeenAt).toBeUndefined()
        expect(view.endedAt).toBeUndefined()
      },
    )

    it('does not let a recent createdAt override a stale heartbeat', () => {
      expect(
        activity({
          createdAt: seenAgo(SECOND),
          lastSeenAt: seenAgo(10 * MINUTE),
        }),
      ).toBe(false)
    })

    test.each([
      { note: 'past', ago: SECOND, active: false },
      { note: 'present', ago: 0, active: false },
      { note: 'future', ago: -SECOND, active: true },
    ])(
      'honors a $note endedAt before the first heartbeat',
      ({ ago, active }) => {
        expect(
          activity({ createdAt: seenAgo(SECOND), endedAt: seenAgo(ago) }),
        ).toBe(active)
      },
    )

    it('rejects a record with an invalid lastSeenAt', () => {
      expect(
        streamView({ lastSeenAt: 'not a date' as DatetimeString }),
      ).toBeUndefined()
    })
  })

  test.each([
    {
      url: 'https://station.example.com/stream',
      expected: 'https://station.example.com/stream',
    },
    { url: undefined, expected: streamUri },
    { url: 'javascript:alert(1)', expected: streamUri },
  ])(
    'falls back from missing canonical URL to $expected',
    ({ url, expected }) => {
      const state = createState()
      addRecord(
        state,
        streamUri,
        place.stream.livestream.$build({
          title: 'A stream',
          createdAt,
          url: url as place.stream.livestream.Main['url'],
        }),
      )
      expect(views.externalRecordView(streamUri, state)?.uri).toBe(expected)
    },
  )

  it('deduplicates and sorts available subscriber profiles by DID, caps at three, and keeps total counts', () => {
    const state = createState()
    addPublication(state)
    const backlinks: AtUriString[] = []
    for (const name of ['e', 'b', 'c', 'a', 'd', 'b']) {
      const actorDid = `did:plc:${name}` as const
      const uri = atUri(
        actorDid,
        site.standard.graph.subscription.$type,
        String(backlinks.length),
      )
      addRecord(
        state,
        uri,
        site.standard.graph.subscription.$build({ publication: pubUri }),
      )
      if (name !== 'a') addActor(state, actorDid)
      backlinks.push(uri)
    }
    const unrelated = atUri(
      'did:plc:unrelated',
      site.standard.graph.subscription.$type,
      'subscription',
    )
    addRecord(
      state,
      unrelated,
      site.standard.graph.subscription.$build({ publication: docUri }),
    )
    addActor(state, 'did:plc:unrelated')
    backlinks.push(unrelated)
    state.externalRecordBacklinks.set(pubUri, backlinks)
    state.externalRecordBacklinkCounts.set(pubUri, {
      [site.standard.graph.subscription.$type]: 100,
    })
    const view = views.externalRecordView(pubUri, state)
    assert(
      view && app.bsky.embed.external.viewArticlePublication.$isTypeOf(view),
    )
    assertValid(view)
    expect(view.subscriptionCount).toBe(100)
    expect(view.subscribers?.map((p) => p.did)).toEqual([
      'did:plc:b',
      'did:plc:c',
      'did:plc:d',
    ])
    state.externalRecordBacklinks.set(pubUri, backlinks.toReversed())
    expect(views.externalRecordView(pubUri, state)).toEqual(view)

    state.profileViewers.set('did:plc:c', {
      did: 'did:plc:c',
      blocking: atUri(did, app.bsky.graph.block.$type, 'block'),
    })
    addLabel(
      state,
      atUri('did:plc:d', site.standard.graph.subscription.$type, '4'),
      '!takedown',
      true,
    )
    const filtered = views.externalRecordView(pubUri, state)
    assert(
      filtered &&
        app.bsky.embed.external.viewArticlePublication.$isTypeOf(filtered),
    )
    expect(filtered.subscribers?.map((p) => p.did)).toEqual([
      'did:plc:b',
      'did:plc:e',
    ])
    expect(filtered.subscriptionCount).toBe(100)
  })

  it('selects subscriber previews using the correct target field and no article or gallery previews', () => {
    const state = createState()
    addPublication(state)
    addArticle(state)
    addActor(state, 'did:plc:reader')
    const recommend = atUri(
      'did:plc:reader',
      site.standard.graph.recommend.$type,
      'recommend',
    )
    const subscribe = atUri(
      'did:plc:reader',
      site.standard.graph.subscription.$type,
      'subscription',
    )
    addRecord(
      state,
      recommend,
      site.standard.graph.recommend.$build({ document: docUri, createdAt }),
    )
    addRecord(
      state,
      subscribe,
      site.standard.graph.subscription.$build({ publication: pubUri }),
    )
    state.externalRecordBacklinks.set(docUri, [recommend, subscribe])
    state.externalRecordBacklinks.set(pubUri, [recommend, subscribe])
    const view = views.externalRecordView(docUri, state)
    assert(view && app.bsky.embed.external.viewArticle.$isTypeOf(view))
    assertValid(view)
    expect(view).not.toHaveProperty('likers')
    expect(view.publisher?.subscribers?.map((p) => p.did)).toEqual([
      'did:plc:reader',
    ])
  })

  test.each([undefined, 0, -1, Number.MAX_SAFE_INTEGER + 1])(
    'handles an engagement count of %s',
    (count) => {
      const state = createState()
      addGallery(state)
      state.externalRecordBacklinkCounts.set(
        galleryUri,
        count === undefined ? {} : { [social.grain.favorite.$type]: count },
      )
      const view = views.externalRecordView(galleryUri, state)
      assert(view && app.bsky.embed.external.viewGallery.$isTypeOf(view))
      expect(view.likeCount).toBe(
        count === undefined || count === 0 ? 0 : undefined,
      )
    },
  )

  test.each([
    'missing',
    'invalid',
    'wrong-collection',
    'taken-down',
    'takedown-label',
    'blocked',
    'deactivated',
    'needs-review',
  ] as const)('omits a %s record', (kind) => {
    const state = createState()
    addGallery(state)
    if (kind === 'missing') state.externalRecords.set(galleryUri, null)
    if (kind === 'invalid')
      state.externalRecords.get(galleryUri)!.record.title = 1
    if (kind === 'wrong-collection')
      state.externalRecords.get(galleryUri)!.record =
        place.stream.livestream.$build({
          title: 'Wrong collection',
          createdAt,
        })
    if (kind === 'taken-down')
      state.externalRecords.get(galleryUri)!.takedownRef = 'ref'
    if (kind === 'takedown-label')
      addLabel(state, galleryUri, '!takedown', true)
    if (kind === 'blocked')
      state.profileViewers.set(did, {
        did,
        blockedBy: atUri(did, app.bsky.graph.block.$type, 'block'),
      })
    if (kind === 'deactivated') {
      addActor(state, did)
      state.actors.get(did)!.upstreamStatus = 'deactivated'
    }
    if (kind === 'needs-review') {
      addLabel(state, galleryUri, 'needs-review')
      state.labels.get(galleryUri)!.needsReview = true
    }
    expect(views.externalRecordView(galleryUri, state)).toBeUndefined()
  })

  describe('with actors from normal hydration', () => {
    const dataplane = createPromiseClient(
      Service,
      createRouterTransport(() => {}),
    )
    const actorHydrator = new ActorHydrator(dataplane)
    const reader = 'did:plc:reader'
    const unavailableStatuses = {
      deactivated: { upstreamStatus: 'deactivated' },
      'taken-down': { takenDown: true },
      suspended: { upstreamStatus: 'suspended' },
      deleted: { exists: false },
      tombstoned: { tombstonedAt: Timestamp.fromDate(new Date(createdAt)) },
    } satisfies Record<string, Partial<ActorInfo>>
    type Status = 'active' | keyof typeof unavailableStatuses

    async function hydrateActors(
      state: HydrationState,
      statuses: Partial<Record<DidString, Status>>,
      includeTakedowns = false,
    ) {
      const dids = Object.keys(statuses) as DidString[]
      using _ = vi.spyOn(dataplane, 'getActors').mockResolvedValue(
        new GetActorsResponse({
          actors: dids.map((actorDid) => {
            const status = statuses[actorDid]!
            return new ActorInfo({
              exists: true,
              handle: 'user.example.com',
              ...(status === 'active' ? {} : unavailableStatuses[status]),
            })
          }),
        }),
      )
      state.actors = await actorHydrator.getActors(dids, { includeTakedowns })
      state.ctx = new HydrateCtx({
        labelers: { dids: [], redact: new Set() },
        viewer: null,
        includeTakedowns,
        features: {} as ScopedFeatureGatesClient,
      })
    }

    test.each(Object.keys(unavailableStatuses) as Status[])(
      'omits a record whose owner is %s',
      async (status) => {
        const state = createState()
        addGallery(state)
        await hydrateActors(state, { [did]: status })
        expect(state.actors.get(did)).toBeNull()
        expect(views.externalRecordView(galleryUri, state)).toBeUndefined()
      },
    )

    test.each([
      { status: 'deactivated', available: true },
      { status: 'taken-down', available: true },
      { status: 'suspended', available: true },
      { status: 'deleted', available: false },
      { status: 'tombstoned', available: false },
    ] as const)(
      'with includeTakedowns, a $status owner keeps the record available: $available',
      async ({ status, available }) => {
        const state = createState()
        addGallery(state)
        await hydrateActors(state, { [did]: status }, true)
        expect(state.actors.get(did) === null).toBe(!available)
        const view = views.externalRecordView(galleryUri, state)
        if (available) {
          assertValid(view)
          expect(view?.associatedProfiles?.map((p) => p.did)).toEqual([did])
        } else {
          expect(view).toBeUndefined()
        }
      },
    )

    it('keeps records whose owner is absent from hydration state', async () => {
      const state = createState()
      addGallery(state)
      await hydrateActors(state, { [reader]: 'active' })
      expect(state.actors.has(did)).toBe(false)
      const view = views.externalRecordView(galleryUri, state)
      assertValid(view)
      expect(view?.associatedProfiles).toEqual([])
    })

    test.each(Object.keys(unavailableStatuses) as Status[])(
      'omits an article and publication whose publisher is %s',
      async (status) => {
        const state = createState()
        addPublication(state)
        addArticle(state)
        await hydrateActors(state, { [did]: 'active', [publisherDid]: status })
        expect(views.externalRecordView(pubUri, state)).toBeUndefined()
        expect(views.externalRecordView(docUri, state)).toBeUndefined()
      },
    )

    test.each(Object.keys(unavailableStatuses) as Status[])(
      'drops gallery photos from a %s actor without changing counts',
      async (status) => {
        const state = createState()
        addGallery(state)
        const kept = addPhoto(state, 'kept')
        const photoUri = atUri(reader, social.grain.photo.$type, 'photo')
        const linkUri = atUri(did, social.grain.gallery.item.$type, 'photo')
        addRecord(
          state,
          photoUri,
          social.grain.photo.$build({ photo: blob, alt: 'leaked' }),
        )
        addRecord(
          state,
          linkUri,
          social.grain.gallery.item.$build({
            gallery: galleryUri,
            item: photoUri,
            createdAt,
            position: -1,
          }),
        )
        state.externalRecordBacklinks.get(galleryUri)!.push(linkUri)
        state.externalRecordBacklinkCounts.set(galleryUri, {
          [social.grain.favorite.$type]: 7,
        })
        await hydrateActors(state, { [did]: 'active', [reader]: status })

        const view = views.externalRecordView(galleryUri, state)
        assert(view && app.bsky.embed.external.viewGallery.$isTypeOf(view))
        assertValid(view)
        expect(
          view.items
            .filter(app.bsky.embed.external.viewGalleryImage.$isTypeOf)
            .map((item) => item.alt),
        ).toEqual(['kept'])
        expect(view.associatedRefs?.map((ref) => ref.uri)).toEqual([
          galleryUri,
          kept.linkUri,
          kept.photoUri,
        ])
        expect(view.associatedProfiles?.map((p) => p.did)).toEqual([did])
        expect(view.likeCount).toBe(7)
      },
    )
  })

  describe('strict source record validation', () => {
    const naive = '2026-01-01T00:00:00'

    function addStream(state: HydrationState, fields: object = {}) {
      addRecord(state, streamUri, {
        ...place.stream.livestream.$build({ title: 'A stream', createdAt }),
        ...fields,
      })
    }

    test.each([
      {
        note: 'article publishedAt',
        uri: docUri,
        add: (state: HydrationState) => {
          addArticle(state, 'https://example.com/blog')
          state.externalRecords!.get(docUri)!.record.publishedAt = naive
        },
      },
      {
        note: 'article updatedAt',
        uri: docUri,
        add: (state: HydrationState) => {
          addArticle(state, 'https://example.com/blog')
          state.externalRecords!.get(docUri)!.record.updatedAt = naive
        },
      },
      {
        note: 'gallery createdAt',
        uri: galleryUri,
        add: (state: HydrationState) => {
          addGallery(state)
          state.externalRecords!.get(galleryUri)!.record.createdAt = naive
        },
      },
      {
        note: 'livestream createdAt',
        uri: streamUri,
        add: (state: HydrationState) => addStream(state, { createdAt: naive }),
      },
      {
        note: 'livestream endedAt',
        uri: streamUri,
        add: (state: HydrationState) => addStream(state, { endedAt: naive }),
      },
      {
        note: 'livestream lastSeenAt',
        uri: streamUri,
        add: (state: HydrationState) => addStream(state, { lastSeenAt: naive }),
      },
    ])('rejects a timezone-less $note', ({ uri, add }) => {
      const state = createState()
      add(state)
      const before = lexStringify(state.externalRecords.get(uri)!.record)
      expect(views.externalRecordView(uri, state)).toBeUndefined()
      expect(lexStringify(state.externalRecords.get(uri)!.record)).toBe(before)
    })

    it('omits gallery items and photos with timezone-less timestamps', () => {
      const state = createState()
      addGallery(state)
      const kept = addPhoto(state, 'kept')
      const badLink = addPhoto(state, 'bad-link')
      state.externalRecords.get(badLink.linkUri)!.record.createdAt = naive
      const badPhoto = addPhoto(state, 'bad-photo')
      state.externalRecords.get(badPhoto.photoUri)!.record.createdAt = naive
      const view = views.externalRecordView(galleryUri, state)
      assert(view && app.bsky.embed.external.viewGallery.$isTypeOf(view))
      assertValid(view)
      expect(view.associatedRefs?.map((ref) => ref.uri)).toEqual([
        galleryUri,
        kept.linkUri,
        kept.photoUri,
      ])
    })

    it('omits subscriber samples with timezone-less timestamps but keeps counts', () => {
      const state = createState()
      addPublication(state)
      addArticle(state)
      addGallery(state)
      const reader = 'did:plc:reader'
      addActor(state, reader)
      const subscribe = atUri(
        reader,
        site.standard.graph.subscription.$type,
        'subscription',
      )
      addRecord(
        state,
        subscribe,
        site.standard.graph.subscription.$build({
          publication: pubUri,
          createdAt: asDatetimeString(createdAt),
        }),
      )
      state.externalRecords.get(subscribe)!.record.createdAt = naive
      state.externalRecordBacklinks.set(pubUri, [subscribe])
      state.externalRecordBacklinkCounts.set(docUri, {
        [site.standard.graph.recommend.$type]: 3,
      })
      state.externalRecordBacklinkCounts.set(pubUri, {
        [site.standard.graph.subscription.$type]: 4,
      })
      state.externalRecordBacklinkCounts.set(galleryUri, {
        [social.grain.favorite.$type]: 5,
      })

      const article = views.externalRecordView(docUri, state)
      assert(article && app.bsky.embed.external.viewArticle.$isTypeOf(article))
      assertValid(article)
      expect(article.likeCount).toBe(3)
      expect(article.publisher?.subscribers).toEqual([])
      expect(article.publisher?.subscriptionCount).toBe(4)
      const gallery = views.externalRecordView(galleryUri, state)
      assert(gallery && app.bsky.embed.external.viewGallery.$isTypeOf(gallery))
      assertValid(gallery)
      expect(gallery.likeCount).toBe(5)
    })

    it('preserves valid timestamps and leaves source records untouched', () => {
      const state = createState()
      addArticle(state, 'https://example.com/blog')
      const updatedAt = '2026-01-02T03:04:05.678+02:00'
      state.externalRecords.get(docUri)!.record.updatedAt = updatedAt
      addStream(state, {
        endedAt: '2026-01-01T00:30:00Z',
        lastSeenAt: '2026-01-01T00:20:00Z',
      })
      const before = [docUri, streamUri].map((uri) =>
        lexStringify(state.externalRecords.get(uri)!.record),
      )
      const article = views.externalRecordView(docUri, state)
      assertValid(article)
      expect(article).toMatchObject({ createdAt, updatedAt })
      const stream = views.externalRecordView(streamUri, state)
      assertValid(stream)
      expect(stream).toMatchObject({
        createdAt,
        startedAt: createdAt,
        endedAt: '2026-01-01T00:30:00Z',
        active: false,
      })
      expect(
        [docUri, streamUri].map((uri) =>
          lexStringify(state.externalRecords.get(uri)!.record),
        ),
      ).toEqual(before)
    })
  })

  it('omits unsupported collections', () => {
    const state = createState()
    const uri = atUri(did, app.bsky.feed.post.$type, 'post')
    addRecord(
      state,
      uri,
      app.bsky.feed.post.$build({ text: 'Not a modality', createdAt }),
    )
    expect(views.externalRecordView(uri, state)).toBeUndefined()
  })

  it('preserves generic record hydration when merging states', () => {
    const first = createState()
    const second = createState()
    addGallery(first)
    addArticle(second, 'https://example.com')
    first.externalRecordBacklinks.set(galleryUri, [])
    second.externalRecordBacklinks.set(docUri, [])
    first.externalRecordBacklinkCounts.set(galleryUri, {})
    second.externalRecordBacklinkCounts.set(docUri, {})
    const merged = mergeStates(first, second)
    expect([...merged.externalRecords!.keys()]).toEqual([galleryUri, docUri])
    expect([...merged.externalRecordBacklinks!.keys()]).toEqual([
      galleryUri,
      docUri,
    ])
    expect([...merged.externalRecordBacklinkCounts!.keys()]).toEqual([
      galleryUri,
      docUri,
    ])
  })
})

describe('pinned root selection by CID', () => {
  const pinCid = 'bafkreigh2akiscaildc5tww2o3w4g5ucuzji75ltsiqg2wfswnns66cinu'
  const stateRoot = (state: HydrationState, uri: AtUriString) =>
    state.externalRecords!.get(uri)!

  /** Add a pinned copy of the root to externalRecordsByRef under pinCid. */
  function pin(
    state: HydrationState,
    uri: AtUriString,
    record: TypedLexMap,
    pinned = pinCid,
  ) {
    state.externalRecordsByRef!.set(genericRecordKey({ uri, cid: pinned }), {
      ...stateRoot(state, uri),
      record,
      cid: pinned,
    })
  }

  const cases: {
    name: string
    uri: AtUriString
    setup: (state: HydrationState) => void
    pinned: TypedLexMap
    title: string | undefined
  }[] = [
    {
      name: 'standalone publication',
      uri: pubUri,
      setup: addPublication,
      pinned: site.standard.publication.$build({
        name: 'Pinned publication',
        url: 'https://pinned.example.com',
      }),
      title: 'Pinned publication',
    },
    {
      name: 'article',
      uri: docUri,
      setup: (state) => {
        addPublication(state)
        addArticle(state)
      },
      pinned: site.standard.document.$build({
        site: pubUri,
        path: '/pinned',
        title: 'Pinned article',
        publishedAt: createdAt,
      }),
      title: 'Pinned article',
    },
    {
      name: 'gallery',
      uri: galleryUri,
      setup: (state) => {
        addGallery(state)
        addPhoto(state, 'one')
      },
      pinned: social.grain.gallery.$build({
        title: 'Pinned gallery',
        createdAt,
      }),
      title: 'Pinned gallery',
    },
    {
      name: 'livestream',
      uri: streamUri,
      setup: (state) =>
        addRecord(
          state,
          streamUri,
          place.stream.livestream.$build({ title: 'Latest stream', createdAt }),
        ),
      pinned: place.stream.livestream.$build({
        title: 'Pinned stream',
        createdAt,
      }),
      title: 'Pinned stream',
    },
  ]

  test.each(cases)(
    '$name: selects the pinned version over latest, with its CID',
    ({ uri, setup, pinned, title }) => {
      const state = createState()
      setup(state)
      addActor(state, did)
      addActor(state, publisherDid)
      const latest = views.externalRecordView(uri, state)
      assert(latest)
      pin(state, uri, pinned)
      const snapshot = JSON.stringify([...state.externalRecords!])

      const view = views.externalRecordView(uri, state, undefined, pinCid)
      assert(view)
      expect(view.title).toBe(title)
      expect(view.title).not.toBe(latest.title)
      expect(view.associatedRefs?.[0]).toMatchObject({ uri, cid: pinCid })
      // Dependencies stay on latest.
      for (const ref of (view.associatedRefs ?? []).slice(1)) {
        expect(ref.cid).toBe(cid)
      }
      expect(JSON.stringify([...state.externalRecords!])).toBe(snapshot)
    },
  )

  test('works with no latest root at all', () => {
    const state = createState()
    addActor(state, publisherDid)
    pin(
      state,
      pubUri,
      site.standard.publication.$build({
        name: 'Only pinned',
        url: 'https://pinned.example.com',
      }),
    )
    expect(views.externalRecordView(pubUri, state)).toBeUndefined()
    const view = views.externalRecordView(pubUri, state, undefined, pinCid)
    expect(view?.title).toBe('Only pinned')
    expect(view?.associatedRefs).toEqual([
      expect.objectContaining({ uri: pubUri, cid: pinCid }),
    ])
  })

  test('missing or null pin never falls back to latest', () => {
    const state = createState()
    addGallery(state)
    expect(views.externalRecordView(galleryUri, state)).toBeDefined()
    expect(
      views.externalRecordView(galleryUri, state, undefined, pinCid),
    ).toBeUndefined()
    state.externalRecordsByRef!.set(
      genericRecordKey({ uri: galleryUri, cid: pinCid }),
      null,
    )
    expect(
      views.externalRecordView(galleryUri, state, undefined, pinCid),
    ).toBeUndefined()
  })

  test('unrenderable pinned publication never falls back to latest', () => {
    const state = createState()
    addPublication(state)
    pin(
      state,
      pubUri,
      site.standard.publication.$build({
        name: 'Bad pin',
        url: 'ftp://pinned.example.com',
      }),
    )
    expect(
      views.externalRecordView(pubUri, state, undefined, pinCid),
    ).toBeUndefined()
    expect(views.externalRecordView(pubUri, state)).toBeDefined()
    // no dependence on latest being renderable
    state.externalRecords!.delete(pubUri)
    expect(
      views.externalRecordView(pubUri, state, undefined, pinCid),
    ).toBeUndefined()
  })

  test('URI-based labels and takedown visibility still apply to the pin', () => {
    const state = createState()
    addGallery(state)
    pin(
      state,
      galleryUri,
      social.grain.gallery.$build({ title: 'Pinned gallery', createdAt }),
    )
    addLabel(state, galleryUri, 'warn')
    const view = views.externalRecordView(galleryUri, state, undefined, pinCid)
    expect(view?.labels?.map((l) => l.val)).toEqual(['warn'])
    addLabel(state, galleryUri, '!takedown', true)
    expect(
      views.externalRecordView(galleryUri, state, undefined, pinCid),
    ).toBeUndefined()
  })
})
