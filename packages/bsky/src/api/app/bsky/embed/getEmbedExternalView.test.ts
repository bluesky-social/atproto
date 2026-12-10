import { once } from 'node:events'
import { createServer as createHttpServer } from 'node:http'
import {
  Code,
  ConnectError,
  createPromiseClient,
  createRouterTransport,
} from '@connectrpc/connect'
import { assert, describe, expect, it, test, vi } from 'vitest'
import {
  type AtUriString,
  type TypedLexMap,
  atUri,
  currentDatetimeString,
  lexStringify,
  parseCid,
} from '@atproto/lex'
import { createServer } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../context.js'
import { FeatureGatesClient } from '../../../../feature-gates/index.js'
import { Hydrator } from '../../../../hydration/hydrator.js'
import { ImageUriBuilder } from '../../../../image/uri.js'
import {
  app,
  type com,
  place,
  site,
  social,
} from '../../../../lexicons/index.js'
import { Service } from '../../../../proto/bsky_connect.js'
import { RecordLookupStatus } from '../../../../proto/bsky_pb.js'
import { Views } from '../../../../views/index.js'
import { VideoUriBuilder } from '../../../../views/util.js'
import register from './getEmbedExternalView.js'

const grainGallery = social.grain.gallery
const grainGalleryItem = social.grain.gallery.item
const grainPhoto = social.grain.photo
const nativeFetch = globalThis.fetch
const author = 'did:plc:author'
const viewer = 'did:plc:viewer'
const labeler = 'did:plc:labeler'
const cid = 'bafyreie5sviu7eeu3vf6n3lrlmqef2vdlwmgzd6zpolov56agdxtshdpda'
const docCid = 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'
const publishedAt = '2026-10-01T00:00:00.000Z'

const docUri = atUri(author, site.standard.document.$type, 'story')
const doc2Uri = atUri(author, site.standard.document.$type, 'story2')
const webDocUri = atUri(author, site.standard.document.$type, 'web')
const pubUri = atUri(author, site.standard.publication.$type, 'publication')
const pub2Uri = atUri(author, site.standard.publication.$type, 'publication2')
const galleryUri = atUri(author, grainGallery.$type, 'gallery')
const galleryUrl = `https://grain.social/profile/${author}/gallery/gallery`
const itemUri = atUri(author, grainGalleryItem.$type, 'item')
const photoUri = atUri(author, grainPhoto.$type, 'photo')
const liveUri = atUri(author, place.stream.livestream.$type, 'live')
const postUri = atUri(author, app.bsky.feed.post.$type, 'post')
const missingDocUri = atUri(author, site.standard.document.$type, 'missing')
const noTitleUri = atUri(author, site.standard.document.$type, 'untitled')
const brokenUri = atUri(author, site.standard.document.$type, 'broken')

// Engagement records live in other repos, so a rendered profile proves the
// record was hydrated.
const recommender = 'did:plc:recommender'
const subscriber = 'did:plc:subscriber'
const favoriter = 'did:plc:favoriter'
const recommendUri = atUri(
  recommender,
  site.standard.graph.recommend.$type,
  'recommend',
)
const subscriptionUri = atUri(
  subscriber,
  site.standard.graph.subscription.$type,
  'subscription',
)
const favoriteUri = atUri(favoriter, social.grain.favorite.$type, 'favorite')
const blockUri = atUri(viewer, app.bsky.graph.block.$type, 'block')

const docUrl = 'https://example.com/blog/story'
const webDocUrl = 'https://web.example.com/posts/hello'
const safeDomains = ['good.com', '*.good.com', 'grain.social']
const blob = {
  $type: 'blob' as const,
  ref: parseCid('bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'),
  mimeType: 'image/jpeg',
  size: 12,
}

type Body = app.bsky.embed.getEmbedExternalView.$OutputBody
type Query = {
  url: string
  canonicalUri?: string
  uris?: string[]
}

async function setup(domains: string[] = safeDomains) {
  await using stack = new AsyncDisposableStack()
  const featureGatesClient = new FeatureGatesClient({})
  const document = (documentSite: string, title = 'Article') =>
    site.standard.document.$build({
      title,
      site: documentSite as site.standard.document.Main['site'],
      path: '/story',
      publishedAt,
    })
  const records = new Map<AtUriString, TypedLexMap>([
    [docUri, document(pubUri)],
    [doc2Uri, document(pubUri, 'Second article')],
    [
      webDocUri,
      site.standard.document.$build({
        title: 'Web article',
        site: 'https://web.example.com',
        path: '/posts/hello',
        publishedAt,
      }),
    ],
    [noTitleUri, document(pubUri, '')],
    // Missing the required `title`.
    [
      brokenUri,
      { $type: site.standard.document.$type, site: pubUri } as TypedLexMap,
    ],
    [
      pubUri,
      site.standard.publication.$build({
        name: 'Publication',
        url: 'https://example.com/blog',
      }),
    ],
    [
      pub2Uri,
      site.standard.publication.$build({
        name: 'Second publication',
        url: 'https://example.com/other',
      }),
    ],
    [
      galleryUri,
      grainGallery.$build({ title: 'Gallery', createdAt: publishedAt }),
    ],
    [
      itemUri,
      grainGalleryItem.$build({
        gallery: galleryUri,
        item: photoUri,
        position: 0,
        createdAt: publishedAt,
      }),
    ],
    [photoUri, grainPhoto.$build({ photo: blob, alt: 'A photo' })],
    [
      recommendUri,
      site.standard.graph.recommend.$build({
        document: docUri,
        createdAt: publishedAt,
      }),
    ],
    [
      subscriptionUri,
      site.standard.graph.subscription.$build({
        publication: pubUri,
        createdAt: publishedAt,
      }),
    ],
    [
      favoriteUri,
      social.grain.favorite.$build({
        subject: galleryUri,
        createdAt: publishedAt,
      }),
    ],
    [
      liveUri,
      place.stream.livestream.$build({
        title: 'Live',
        url: 'https://good.com/replication',
        canonicalUrl: 'https://good.com/author',
        createdAt: publishedAt,
        lastSeenAt: currentDatetimeString(),
        thumb: blob,
      }),
    ],
    [
      postUri,
      app.bsky.feed.post.$build({ text: 'Hi', createdAt: publishedAt }),
    ],
  ])
  const cids = new Map<string, string>([[docUri, docCid]])
  /** Backlink results keyed by `backlinkKey(target, collection)`. */
  const backlinks = new Map<string, AtUriString[]>([
    [backlinkKey(galleryUri, grainGalleryItem.$type), [itemUri]],
  ])
  const viewerSubscriptions = new Map<AtUriString, AtUriString>()
  const viewerLikes = new Map<AtUriString, AtUriString>()
  const takenDown = new Set<string>()
  /** DIDs the viewer blocks. */
  const blocking = new Set<string>()
  // Record batches including any of these URIs fail.
  const failing = new Set<string>()
  const labels: com.atproto.label.defs.Label[] = []
  const lookup = (uri: string) => {
    const record = records.get(uri as AtUriString)
    const recordCid = cids.get(uri) ?? cid
    return {
      ref: { uri, cid: recordCid },
      status: takenDown.has(uri)
        ? RecordLookupStatus.TAKEN_DOWN
        : record
          ? RecordLookupStatus.FOUND
          : RecordLookupStatus.NOT_FOUND,
      record: record
        ? { cid: recordCid, record: Buffer.from(lexStringify(record)) }
        : undefined,
    }
  }
  const dataplane = createPromiseClient(
    Service,
    createRouterTransport(({ service }) => {
      service(Service, {
        getRecordsByURI: ({ uris }) => {
          if (uris.some((uri) => failing.has(uri))) {
            throw new ConnectError('lookup failed', Code.Unavailable)
          }
          return { results: uris.map(lookup) }
        },
        getAtmosphereBacklinkCounts: ({ targetUris }) => ({
          results: targetUris.map((targetUri) => ({
            targetUri,
            counts: {
              [site.standard.graph.recommend.$type]: 7n,
              [site.standard.graph.subscription.$type]: 4n,
              [social.grain.favorite.$type]: 9n,
            },
          })),
        }),
        getAtmosphereBacklinks: ({ collection, targetUri }) => ({
          backlinks: (
            backlinks.get(backlinkKey(targetUri, collection)) ?? []
          ).map((uri) => ({ uri })),
        }),
        getAtmosphereBacklinksByActor: ({
          targetUris,
          actorDid,
          collection,
        }) => ({
          results: targetUris.map((targetUri) => {
            const interaction =
              actorDid !== viewer
                ? undefined
                : collection === site.standard.graph.subscription.$type
                  ? viewerSubscriptions.get(targetUri as AtUriString)
                  : collection === site.standard.graph.recommend.$type ||
                      collection === social.grain.favorite.$type
                    ? viewerLikes.get(targetUri as AtUriString)
                    : undefined
            return { targetUri, uris: interaction ? [interaction] : [] }
          }),
        }),
        getActors: ({ dids }) => ({
          actors: dids.map(() => ({ exists: true, handle: 'author.test' })),
        }),
        getRelationships: ({ targetDids }) => ({
          relationships: targetDids.map((did) =>
            blocking.has(did) ? { blocking: blockUri } : {},
          ),
        }),
        getLabels: () => ({
          labels: labels.map((label) => Buffer.from(lexStringify(label))),
        }),
      })
    }),
  )
  const hydrator = new Hydrator(dataplane, [labeler], {
    debugFieldAllowedDids: new Set(),
    featureGatesClient,
  })
  const views = new Views({
    imgUriBuilder: new ImageUriBuilder('https://images.example.com'),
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
  const ctx = {
    cfg: { externalRecordsSafeDomains: domains },
    hydrator,
    views,
    reqLabelers: () => ({ dids: [labeler], redact: new Set([labeler]) }),
    authVerifier: {
      standardReadOptional:
        () =>
        async ({ req }) =>
          req.headers.authorization === 'Bearer viewer'
            ? { credentials: { type: 'standard', iss: viewer, aud: author } }
            : { credentials: { type: 'none', iss: null } },
    } satisfies Pick<AppContext['authVerifier'], 'standardReadOptional'>,
  } as unknown as AppContext
  const xrpc = createServer([], { validateResponse: true })
  register(xrpc, ctx)
  const server = stack.use(createHttpServer(xrpc.router))
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const address = server.address()
  if (!address || typeof address === 'string')
    throw new Error('Missing listen address')

  const spies = {
    hydrate: vi.spyOn(hydrator, 'hydrateEmbedExternalViewFromUris'),
    lookup: vi.spyOn(dataplane, 'getRecordsByURI'),
    data: vi.spyOn(views, 'externalRecordView'),
    legacy: vi.spyOn(views, 'externalEmbedFromStandardSiteRecords'),
  }
  const resources = stack.move()
  return {
    dataplane,
    records,
    backlinks,
    viewerSubscriptions,
    viewerLikes,
    /** Link the stored recommendation, subscription and favorite records. */
    linkEngagement: () => {
      backlinks.set(backlinkKey(docUri, site.standard.graph.recommend.$type), [
        recommendUri,
      ])
      backlinks.set(
        backlinkKey(pubUri, site.standard.graph.subscription.$type),
        [subscriptionUri],
      )
      backlinks.set(backlinkKey(galleryUri, social.grain.favorite.$type), [
        favoriteUri,
      ])
    },
    cids,
    takenDown,
    blocking,
    failing,
    labels,
    spies,
    /** Root hydration invocations, excluding nested dependency passes. */
    roots: () =>
      spies.hydrate.mock.calls
        .filter(([, , options]) => !options?.seenRecordKeys)
        .map(([uris]) => uris),
    lookedUp: () => spies.lookup.mock.calls.flatMap(([{ uris }]) => uris),
    query: async (
      { url, canonicalUri, uris }: Query,
      authenticated = false,
    ) => {
      const request = new URL(
        `http://127.0.0.1:${address.port}/xrpc/${app.bsky.embed.getEmbedExternalView.$lxm}`,
      )
      request.searchParams.set('url', url)
      if (canonicalUri !== undefined)
        request.searchParams.set('canonicalUri', canonicalUri)
      for (const uri of uris ?? []) request.searchParams.append('uris', uri)
      const response = await nativeFetch(request, {
        headers: authenticated ? { authorization: 'Bearer viewer' } : {},
      })
      return { status: response.status, body: (await response.json()) as Body }
    },
    async [Symbol.asyncDispose]() {
      for (const spy of Object.values(spies)) spy.mockRestore()
      await resources.disposeAsync()
    },
  }
}

const backlinkKey = (targetUri: string, collection: string) =>
  `${targetUri}|${collection}`

const uriList = (refs: { uri: string }[] | undefined) => refs?.map((r) => r.uri)

const unavailableResponse = {
  validationErrors: [
    { code: 'RecordUnavailable', message: expect.any(String) },
  ],
}

/** Both request formats that normalize to a Standard.site root. */
const formats = (uri: AtUriString, url: string): [string, Query][] => [
  ['canonicalUri', { url, canonicalUri: uri }],
  ['legacy uris', { url, uris: [uri] }],
]

describe('app.bsky.embed.getEmbedExternalView', () => {
  test.each([
    {
      name: 'publication',
      canonicalUri: pubUri,
      url: 'https://example.com/blog',
    },
    { name: 'article publisher', canonicalUri: docUri, url: docUrl },
  ])(
    'populates authenticated $name subscription state in modality data',
    async ({ canonicalUri, url }) => {
      await using fixture = await setup()
      const subscription = atUri(
        viewer,
        site.standard.graph.subscription.$type,
        'sub',
      )
      fixture.viewerSubscriptions.set(pubUri, subscription)
      using byActor = vi.spyOn(
        fixture.dataplane,
        'getAtmosphereBacklinksByActor',
      )
      const publicationViewer = ({ data }: Body) => {
        assert(data)
        if (app.bsky.embed.external.viewArticle.$isTypeOf(data))
          return data.publisher?.viewer
        assert(app.bsky.embed.external.viewArticlePublication.$isTypeOf(data))
        return data.viewer
      }

      const anonymous = await fixture.query({ canonicalUri, url })
      expect(anonymous.status).toBe(200)
      expect(publicationViewer(anonymous.body)).toBeUndefined()
      expect(byActor).not.toHaveBeenCalled()
      const subscribed = await fixture.query({ canonicalUri, url }, true)
      expect(subscribed.status).toBe(200)
      expect(publicationViewer(subscribed.body)).toEqual({ subscription })
      expect(uriList(subscribed.body.associatedRefs)).not.toContain(
        subscription,
      )
      fixture.viewerSubscriptions.clear()
      const unsubscribed = await fixture.query({ canonicalUri, url }, true)
      expect(unsubscribed.status).toBe(200)
      expect(publicationViewer(unsubscribed.body)).toEqual({})
    },
  )

  test.each([
    {
      name: 'article',
      canonicalUri: docUri,
      url: docUrl,
      collection: site.standard.graph.recommend.$type,
      likeCount: 7,
    },
    {
      name: 'gallery',
      canonicalUri: galleryUri,
      url: galleryUrl,
      collection: social.grain.favorite.$type,
      likeCount: 9,
    },
  ] as const)(
    'hydrates authenticated $name own-like state without arbitrary liker previews',
    async ({ canonicalUri, url, collection, likeCount }) => {
      await using fixture = await setup()
      fixture.linkEngagement()
      const like = atUri(viewer, collection, 'own-like')
      fixture.viewerLikes.set(canonicalUri, like)
      const modality = ({ data }: Body) => {
        assert(data)
        if (app.bsky.embed.external.viewArticle.$isTypeOf(data)) return data
        assert(app.bsky.embed.external.viewGallery.$isTypeOf(data))
        return data
      }

      const anonymous = await fixture.query({ canonicalUri, url })
      expect(anonymous.status).toBe(200)
      expect(modality(anonymous.body).viewer).toBeUndefined()
      const liked = await fixture.query({ canonicalUri, url }, true)
      expect(liked.status).toBe(200)
      expect(modality(liked.body)).toMatchObject({
        likeCount,
        viewer: { like },
      })
      expect(liked.body.data).not.toHaveProperty('likers')
      expect(uriList(liked.body.associatedRefs)).not.toContain(like)
      expect(fixture.lookedUp()).not.toContain(recommendUri)
      expect(fixture.lookedUp()).not.toContain(favoriteUri)

      fixture.viewerLikes.clear()
      const unliked = await fixture.query({ canonicalUri, url }, true)
      expect(unliked.status).toBe(200)
      expect(modality(unliked.body).viewer).toEqual({})
    },
  )

  describe('validation errors', () => {
    test.each([
      {
        name: 'mismatched article URL',
        canonicalUri: docUri,
        url: 'https://example.com/blog/other',
        code: 'UrlMismatch',
      },
      {
        name: 'untrusted gallery destination',
        canonicalUri: galleryUri,
        url: 'https://evil.com/gallery',
        code: 'UntrustedDestination',
      },
      {
        name: 'unregistered record type',
        canonicalUri: postUri,
        url: 'https://good.com/post',
        code: 'UnsupportedRecordType',
      },
      {
        name: 'unavailable record',
        canonicalUri: missingDocUri,
        url: docUrl,
        code: 'RecordUnavailable',
      },
    ])(
      'explains $name without returning an XRPC error',
      async ({ canonicalUri, url, code }) => {
        await using fixture = await setup()
        const { status, body } = await fixture.query({ canonicalUri, url })
        expect(status).toBe(200)
        expect(body.validationErrors).toEqual([
          { code, message: expect.any(String) },
        ])
        expect(body.validationErrors?.[0].message.length).toBeGreaterThan(0)
        expect(body.data).toBeUndefined()
        expect(body.view).toBeUndefined()
        expect(body.associatedRefs).toBeUndefined()
        expect(fixture.spies.data).not.toHaveBeenCalled()
        expect(fixture.spies.legacy).not.toHaveBeenCalled()
      },
    )
  })

  describe('input normalization', () => {
    test.each([
      ['no URI input', {}],
      ['an empty legacy array', { uris: [] }],
      ['only non-Standard.site legacy URIs', { uris: [galleryUri, postUri] }],
      [
        'only ineligible legacy URIs',
        {
          uris: [
            `at://author.test/site.standard.document/story`,
            `at://${author}/site.standard.document`,
          ],
        },
      ],
      [
        'an ineligible canonicalUri, ignoring a valid legacy URI',
        {
          canonicalUri: `at://${author}/site.standard.document`,
          uris: [docUri],
        },
      ],
      [
        'a handle-based canonicalUri',
        { canonicalUri: 'at://author.test/site.standard.document/story' },
      ],
    ] as [string, Partial<Query>][])(
      'returns {} without hydration for %s',
      async (_, query) => {
        await using fixture = await setup()
        const { status, body } = await fixture.query({ url: docUrl, ...query })
        expect(status).toBe(200)
        expect(body).toEqual({})
        expect(fixture.spies.hydrate).not.toHaveBeenCalled()
        expect(fixture.spies.lookup).not.toHaveBeenCalled()
      },
    )

    test.each([
      ['a document before a publication', [pubUri, docUri], docUri],
      [
        'a document after a publication and other records',
        [galleryUri, pubUri, docUri],
        docUri,
      ],
      ['the first document', [doc2Uri, docUri, pubUri], doc2Uri],
      [
        'a publication when there is no document',
        [galleryUri, pub2Uri, pubUri],
        pub2Uri,
      ],
      ['a publication alone', [pubUri], pubUri],
    ] as [string, AtUriString[], AtUriString][])(
      'legacy normalization selects %s',
      async (_, uris, expected) => {
        await using fixture = await setup(['example.com'])
        await fixture.query({ url: docUrl, uris })
        expect(fixture.roots()).toEqual([[expected]])
      },
    )

    it('prefers canonicalUri over every legacy URI', async () => {
      await using fixture = await setup()
      const { body } = await fixture.query({
        url: galleryUrl,
        canonicalUri: galleryUri,
        uris: [docUri, pubUri],
      })
      expect(fixture.roots()).toEqual([[galleryUri]])
      expect(fixture.spies.hydrate).toHaveBeenCalledWith(
        [galleryUri],
        expect.objectContaining({
          xrpcEndpoint: app.bsky.embed.getEmbedExternalView.$lxm,
        }),
        { knownInteractors: true },
      )
      expect(fixture.lookedUp()).not.toContain(docUri)
      expect(fixture.lookedUp()).not.toContain(pubUri)
      expect(body.data?.$type).toBe(app.bsky.embed.external.viewGallery.$type)
    })

    it('does not fall back when the selected document is unavailable', async () => {
      await using fixture = await setup()
      const { status, body } = await fixture.query({
        url: docUrl,
        uris: [missingDocUri, pubUri],
      })
      expect(status).toBe(200)
      expect(body).toEqual(unavailableResponse)
      expect(fixture.roots()).toEqual([[missingDocUri]])
      expect(fixture.lookedUp()).not.toContain(pubUri)
    })

    it('does not retry with the publication when validation fails', async () => {
      await using fixture = await setup()
      const { body } = await fixture.query({
        url: 'https://example.com/blog/different',
        uris: [docUri, pubUri],
      })
      expect(fixture.roots()).toEqual([[docUri]])
      expect(uriList(body.unverifiedAssociatedRefs)).toEqual([docUri, pubUri])
      expect(body.view).toBeUndefined()
      expect(body.data).toBeUndefined()
    })
  })

  describe('explicit canonicalUri never falls back to legacy uris', () => {
    const fallback = [docUri, pubUri]

    it('when the record is unavailable', async () => {
      await using fixture = await setup()
      const { body } = await fixture.query({
        url: docUrl,
        canonicalUri: missingDocUri,
        uris: fallback,
      })
      expect(body).toEqual(unavailableResponse)
      expect(fixture.roots()).toEqual([[missingDocUri]])
      expect(fixture.lookedUp()).not.toContain(docUri)
    })

    it('when the record is untrusted', async () => {
      await using fixture = await setup()
      const { body } = await fixture.query({
        url: 'https://evil.com/gallery',
        canonicalUri: galleryUri,
        uris: fallback,
      })
      expect(body.unverifiedAssociatedRefs?.[0].uri).toBe(galleryUri)
      expect(fixture.lookedUp()).not.toContain(docUri)
    })

    it('when the record cannot be rendered', async () => {
      await using fixture = await setup()
      const { body } = await fixture.query({
        url: docUrl,
        canonicalUri: noTitleUri,
        uris: fallback,
      })
      expect(body.view).toBeUndefined()
      expect(body.data).toBeUndefined()
      expect(fixture.lookedUp()).not.toContain(docUri)
    })
  })

  describe('hydration', () => {
    test.each(formats(docUri, docUrl))(
      'hydrates only the canonical root and discovers the publication (%s)',
      async (_, query) => {
        await using fixture = await setup()
        const { body } = await fixture.query(query)
        expect(fixture.roots()).toEqual([[docUri]])
        expect(fixture.lookedUp()).toContain(pubUri)
        expect(uriList(body.associatedRefs)?.includes(pubUri)).toBe(true)
      },
    )

    it('uses hydration CIDs and keeps refs and records index-aligned', async () => {
      await using fixture = await setup()
      const { body } = await fixture.query({
        url: docUrl,
        canonicalUri: docUri,
      })
      expect(body.associatedRefs).toEqual([
        { $type: 'com.atproto.repo.strongRef', uri: docUri, cid: docCid },
        { $type: 'com.atproto.repo.strongRef', uri: pubUri, cid },
      ])
      expect(body.associatedRecords).toEqual([
        { ...fixtureRecord(fixture, docUri) },
        { ...fixtureRecord(fixture, pubUri) },
      ])
      expect(body.unverifiedAssociatedRefs).toBeUndefined()
      expect(body.unverifiedAssociatedRecords).toBeUndefined()
    })
  })

  describe('Standard.site', () => {
    test.each([
      {
        canonicalUri: docUri,
        url: 'https://EXAMPLE.com:443/blog/story/?view=reader#section',
      },
      {
        canonicalUri: docUri,
        url: 'https://EXAMPLE.com:443/blog/story/section?view=reader#section',
      },
      {
        canonicalUri: pubUri,
        url: 'https://EXAMPLE.com:443/blog/section?view=reader#section',
      },
    ])(
      'normalizes compose URL eligibility without requiring webpage associations: $url',
      async ({ canonicalUri, url }) => {
        await using fixture = await setup()
        const { status, body } = await fixture.query(
          { canonicalUri, url },
          true,
        )
        expect(status).toBe(200)
        expect(body.validationErrors).toBeUndefined()
        expect(body.associatedRefs?.[0].uri).toBe(canonicalUri)
        expect(body.view?.external.uri).toBe(url)
        expect(body.data).toBeDefined()
      },
    )

    test.each(formats(docUri, docUrl))(
      'a document with its publication returns a legacy view and article data (%s)',
      async (_, query) => {
        await using fixture = await setup()
        const { status, body } = await fixture.query(query)
        expect(status).toBe(200)
        expect(body.view?.external).toMatchObject({
          uri: docUrl,
          title: 'Article',
          associatedRefs: body.associatedRefs,
        })
        expect(app.bsky.embed.external.viewArticle.$matches(body.data)).toBe(
          true,
        )
        expect(body.data).toMatchObject({
          uri: docUrl,
          title: 'Article',
          likeCount: 7,
          publisher: { title: 'Publication', subscriptionCount: 4 },
        })
        expect(uriList(body.associatedRefs)).toEqual([docUri, pubUri])
        expect(fixture.spies.data).toHaveBeenCalledOnce()
        expect(fixture.spies.legacy).toHaveBeenCalledOnce()
      },
    )

    test.each(formats(webDocUri, webDocUrl))(
      'a web-URL document succeeds without a publication (%s)',
      async (_, query) => {
        await using fixture = await setup()
        const { body } = await fixture.query(query)
        expect(body.view?.external.title).toBe('Web article')
        expect(app.bsky.embed.external.viewArticle.$matches(body.data)).toBe(
          true,
        )
        expect(uriList(body.associatedRefs)).toEqual([webDocUri])
      },
    )

    describe.each([false, true])('authenticated: %s', (authenticated) => {
      test.each([
        { canonicalUri: docUri, url: docUrl, refs: [docUri, pubUri] },
        { canonicalUri: webDocUri, url: webDocUrl, refs: [webDocUri] },
        {
          canonicalUri: pubUri,
          url: 'https://example.com/blog',
          refs: [pubUri],
        },
      ])(
        'accepts both preview formats for a custom-domain subpath: $canonicalUri',
        async ({ canonicalUri, url: articleUrl, refs }) => {
          await using fixture = await setup()
          const url = `${articleUrl}/l-quote/2.1_197-2.1_226#2.1_197`
          const { status, body } = await fixture.query(
            { canonicalUri, url },
            authenticated,
          )
          expect(status).toBe(200)
          expect(body.view?.external).toMatchObject({
            uri: url,
            associatedRefs: body.associatedRefs,
          })
          const schema =
            canonicalUri === pubUri
              ? app.bsky.embed.external.viewArticlePublication
              : app.bsky.embed.external.viewArticle
          expect(schema.$matches(body.data)).toBe(true)
          expect(body.validationErrors).toBeUndefined()
          expect(uriList(body.associatedRefs)).toEqual(refs)
          expect(body.unverifiedAssociatedRefs).toBeUndefined()
        },
      )
    })

    it('accepts subpaths for anonymous legacy Cardy requests', async () => {
      await using fixture = await setup()
      const { status, body } = await fixture.query({
        url: `${docUrl}/l-quote/123`,
        uris: [docUri],
      })
      expect(status).toBe(200)
      expect(uriList(body.associatedRefs)).toEqual([docUri, pubUri])
      expect(body.unverifiedAssociatedRefs).toBeUndefined()
      expect(body.view).toBeDefined()
      expect(app.bsky.embed.external.viewArticle.$matches(body.data)).toBe(true)
      expect(body.validationErrors).toBeUndefined()
    })

    test.each(formats(pubUri, 'https://example.com/blog'))(
      'a publication returns a legacy view and publication data (%s)',
      async (_, query) => {
        await using fixture = await setup()
        const { body } = await fixture.query(query)
        expect(body.view?.external).toMatchObject({
          uri: 'https://example.com/blog',
          title: 'Publication',
        })
        expect(
          app.bsky.embed.external.viewArticlePublication.$matches(body.data),
        ).toBe(true)
        expect(uriList(body.associatedRefs)).toEqual([pubUri])
      },
    )

    test.each([
      ['a URL mismatch', docUri, 'https://example.com/blog/other'],
      ['a different host', docUri, 'https://evil.com/blog/story'],
      ['a publication URL mismatch', pubUri, 'https://example.com/other'],
      ['a partial article slug', docUri, `${docUrl}-other/extra`],
      [
        'a lookalike origin',
        docUri,
        'https://example.com.evil.test/blog/story/extra',
      ],
    ] as [string, AtUriString, string][])(
      'returns unverified output without building views for %s, even on an allowlisted host',
      async (_, uri, url) => {
        await using fixture = await setup(['example.com', 'evil.com'])
        const { status, body } = await fixture.query(
          { url, canonicalUri: uri },
          true,
        )
        expect(status).toBe(200)
        expect(body.unverifiedAssociatedRefs?.[0].uri).toBe(uri)
        expect(body.unverifiedAssociatedRecords?.length).toBe(
          body.unverifiedAssociatedRefs?.length,
        )
        expect(body.view).toBeUndefined()
        expect(body.data).toBeUndefined()
        expect(body.associatedRefs).toBeUndefined()
        expect(body.associatedRecords).toBeUndefined()
        expect(fixture.spies.data).not.toHaveBeenCalled()
        expect(fixture.spies.legacy).not.toHaveBeenCalled()
      },
    )

    it('keeps the hydrated document in unverified output when its publication is missing', async () => {
      await using fixture = await setup()
      fixture.records.delete(pubUri)
      const { body } = await fixture.query({
        url: docUrl,
        canonicalUri: docUri,
      })
      expect(uriList(body.unverifiedAssociatedRefs)).toEqual([docUri])
      expect(body.unverifiedAssociatedRecords).toEqual([
        fixtureRecord(fixture, docUri),
      ])
      expect(fixture.spies.data).not.toHaveBeenCalled()
      expect(fixture.spies.legacy).not.toHaveBeenCalled()
    })

    it('keeps an invalid-bodied document in unverified output', async () => {
      await using fixture = await setup()
      const { body } = await fixture.query({
        url: docUrl,
        canonicalUri: brokenUri,
      })
      expect(uriList(body.unverifiedAssociatedRefs)?.[0]).toBe(brokenUri)
      expect(body.view).toBeUndefined()
      expect(fixture.spies.legacy).not.toHaveBeenCalled()
    })

    it('returns normal associations without data or view when records validate but cannot render', async () => {
      await using fixture = await setup()
      const { body } = await fixture.query({
        url: docUrl,
        canonicalUri: noTitleUri,
      })
      expect(body.view).toBeUndefined()
      expect(body.data).toBeUndefined()
      expect(uriList(body.associatedRefs)).toEqual([noTitleUri, pubUri])
      expect(body.unverifiedAssociatedRefs).toBeUndefined()
    })

    it('includes labels on the legacy view and generic data', async () => {
      await using fixture = await setup()
      fixture.labels.push({
        src: labeler,
        uri: docUri,
        val: 'spicy',
        cts: publishedAt,
      })
      const { body } = await fixture.query({
        url: docUrl,
        canonicalUri: docUri,
      })
      expect(body.view?.external.labels?.map((l) => l.val)).toEqual(['spicy'])
      expect(
        (body.data as { labels?: { val: string }[] }).labels?.map((l) => l.val),
      ).toEqual(['spicy'])
    })
  })

  describe('persisted associations', () => {
    const engagementUris = [recommendUri, subscriptionUri, favoriteUri]
    const didsOf = (profiles: unknown) =>
      (profiles as { did: string }[] | undefined)?.map((p) => p.did)

    /** The persisted subset is the same everywhere it is exposed. */
    const expectPersisted = (
      refs: { uri: string }[] | undefined,
      records: unknown[] | undefined,
      expected: AtUriString[],
    ) => {
      expect(uriList(refs)).toEqual(expected)
      expect(records).toHaveLength(expected.length)
      for (const uri of engagementUris) expect(uriList(refs)).not.toContain(uri)
    }

    test.each(formats(docUri, docUrl))(
      'an article renders subscriber previews but persists only the document and publication (%s)',
      async (_, query) => {
        await using fixture = await setup()
        fixture.linkEngagement()
        const { body } = await fixture.query(query)
        expect(fixture.lookedUp()).not.toContain(recommendUri)
        expect(fixture.lookedUp()).toContain(subscriptionUri)
        expect(app.bsky.embed.external.viewArticle.$matches(body.data)).toBe(
          true,
        )
        const data = body.data as { publisher?: { subscribers?: unknown } }
        expect(data).not.toHaveProperty('likers')
        expect(didsOf(data.publisher?.subscribers)).toEqual([subscriber])
        expectPersisted(body.associatedRefs, body.associatedRecords, [
          docUri,
          pubUri,
        ])
        expect(body.associatedRefs).toEqual([
          { $type: 'com.atproto.repo.strongRef', uri: docUri, cid: docCid },
          { $type: 'com.atproto.repo.strongRef', uri: pubUri, cid },
        ])
        expect(body.associatedRecords).toEqual([
          fixtureRecord(fixture, docUri),
          fixtureRecord(fixture, pubUri),
        ])
        expect(uriList(body.view?.external.associatedRefs)).toEqual([
          docUri,
          pubUri,
        ])
        expect(body.unverifiedAssociatedRefs).toBeUndefined()
      },
    )

    it('a publication renders subscriber previews but persists only itself', async () => {
      await using fixture = await setup()
      fixture.linkEngagement()
      const { body } = await fixture.query({
        url: 'https://example.com/blog',
        canonicalUri: pubUri,
      })
      expect(
        app.bsky.embed.external.viewArticlePublication.$matches(body.data),
      ).toBe(true)
      expect(
        didsOf((body.data as { subscribers?: unknown }).subscribers),
      ).toEqual([subscriber])
      expectPersisted(body.associatedRefs, body.associatedRecords, [pubUri])
      expect(uriList(body.view?.external.associatedRefs)).toEqual([pubUri])
    })

    it('a gallery renders images but persists only the gallery, item and photo', async () => {
      await using fixture = await setup()
      fixture.linkEngagement()
      const { body } = await fixture.query({
        url: galleryUrl,
        canonicalUri: galleryUri,
      })
      expect(fixture.lookedUp()).not.toContain(favoriteUri)
      expect(app.bsky.embed.external.viewGallery.$matches(body.data)).toBe(true)
      expect(body.data).toMatchObject({
        uri: `https://grain.social/profile/${author}/gallery/gallery`,
        items: [{ alt: 'A photo' }],
      })
      expect(body.data).not.toHaveProperty('likers')
      expectPersisted(body.associatedRefs, body.associatedRecords, [
        galleryUri,
        itemUri,
        photoUri,
      ])
      expect(body.associatedRecords).toEqual([
        fixtureRecord(fixture, galleryUri),
        fixtureRecord(fixture, itemUri),
        fixtureRecord(fixture, photoUri),
      ])
    })

    test.each([
      ['verified', galleryUrl],
      ['unverified', 'https://evil.com/gallery/1'],
    ])(
      'excludes foreign gallery memberships from %s associations',
      async (trust, url) => {
        await using fixture = await setup()
        const foreignItem = atUri(viewer, grainGalleryItem.$type, 'foreign')
        const foreignPhoto = atUri(viewer, grainPhoto.$type, 'foreign')
        fixture.records.set(
          foreignItem,
          grainGalleryItem.$build({
            gallery: galleryUri,
            item: foreignPhoto,
            createdAt: publishedAt,
          }),
        )
        fixture.records.set(
          foreignPhoto,
          grainPhoto.$build({ photo: blob, alt: 'Foreign photo' }),
        )
        fixture.backlinks.set(backlinkKey(galleryUri, grainGalleryItem.$type), [
          itemUri,
          foreignItem,
        ])
        const { status, body } = await fixture.query({
          url,
          canonicalUri: galleryUri,
        })
        expect(status).toBe(200)
        expect(fixture.lookedUp()).toContain(foreignPhoto)
        const refs =
          trust === 'verified'
            ? body.associatedRefs
            : body.unverifiedAssociatedRefs
        const records =
          trust === 'verified'
            ? body.associatedRecords
            : body.unverifiedAssociatedRecords
        expectPersisted(refs, records, [galleryUri, itemUri, photoUri])
        expect(refs).toMatchObject([
          { uri: galleryUri, cid },
          { uri: itemUri, cid },
          { uri: photoUri, cid },
        ])
        expect(records).toEqual([
          fixtureRecord(fixture, galleryUri),
          fixtureRecord(fixture, itemUri),
          fixtureRecord(fixture, photoUri),
        ])
        if (trust === 'verified') {
          expect(body.data).toMatchObject({ items: [{ alt: 'A photo' }] })
        } else {
          expect(body.associatedRefs).toBeUndefined()
          expect(body.associatedRecords).toBeUndefined()
          expect(body.data).toBeUndefined()
          expect(fixture.spies.data).not.toHaveBeenCalled()
        }
      },
    )

    it('persists a gallery photo that omits alt exactly as stored', async () => {
      await using fixture = await setup()
      fixture.records.set(
        photoUri,
        grainPhoto.$build({
          photo: blob,
          aspectRatio: { width: 3, height: 2 },
          createdAt: publishedAt,
        }),
      )
      const { body } = await fixture.query({
        url: galleryUrl,
        canonicalUri: galleryUri,
      })
      expect(app.bsky.embed.external.viewGallery.$matches(body.data)).toBe(true)
      expect(body.data).toMatchObject({
        items: [{ aspectRatio: { width: 3, height: 2 } }],
      })
      expect((body.data as { items: object[] }).items[0]).not.toHaveProperty(
        'alt',
      )
      expectPersisted(body.associatedRefs, body.associatedRecords, [
        galleryUri,
        itemUri,
        photoUri,
      ])
      const persistedPhoto = body.associatedRecords?.[2]
      expect(persistedPhoto).not.toHaveProperty('alt')
      expect(JSON.stringify(persistedPhoto)).toBe(
        lexStringify(fixture.records.get(photoUri)!),
      )
    })

    test.each([
      [
        'an article',
        { url: 'https://example.com/blog/other', canonicalUri: docUri },
        [docUri, pubUri],
      ],
      [
        'a legacy article',
        { url: 'https://example.com/blog/other', uris: [docUri] },
        [docUri, pubUri],
      ],
      [
        'a publication',
        { url: 'https://example.com/other', canonicalUri: pubUri },
        [pubUri],
      ],
      [
        'a gallery',
        { url: 'https://evil.com/gallery', canonicalUri: galleryUri },
        [galleryUri, itemUri, photoUri],
      ],
    ] as [string, Query, AtUriString[]][])(
      'puts the same filtered subset in unverified output for %s',
      async (_, query, expected) => {
        await using fixture = await setup()
        fixture.linkEngagement()
        const { body } = await fixture.query(query)
        expectPersisted(
          body.unverifiedAssociatedRefs,
          body.unverifiedAssociatedRecords,
          expected,
        )
        expect(body.associatedRefs).toBeUndefined()
        expect(body.associatedRecords).toBeUndefined()
        expect(body.view).toBeUndefined()
        expect(body.data).toBeUndefined()
        expect(fixture.spies.data).not.toHaveBeenCalled()
        expect(fixture.spies.legacy).not.toHaveBeenCalled()
      },
    )

    it('keeps an unsupported canonical recommendation in unverified output without its dependencies', async () => {
      await using fixture = await setup()
      fixture.linkEngagement()
      const { body } = await fixture.query({
        url: 'https://good.com/recommend',
        canonicalUri: recommendUri,
      })
      expect(body.unverifiedAssociatedRefs).toEqual([
        { $type: 'com.atproto.repo.strongRef', uri: recommendUri, cid },
      ])
      expect(body.unverifiedAssociatedRecords).toEqual([
        fixtureRecord(fixture, recommendUri),
      ])
      expect(body.validationErrors).toEqual([
        { code: 'UnsupportedRecordType', message: expect.any(String) },
      ])
      expect(body.associatedRefs).toBeUndefined()
    })

    it('keeps unsupported subscriptions and favorites in unverified output, only themselves', async () => {
      await using fixture = await setup()
      fixture.linkEngagement()
      for (const uri of [subscriptionUri, favoriteUri]) {
        const { body } = await fixture.query({
          url: 'https://good.com/engagement',
          canonicalUri: uri,
        })
        expect(uriList(body.unverifiedAssociatedRefs)).toEqual([uri])
        expect(body.associatedRefs).toBeUndefined()
        expect(body.validationErrors?.[0].code).toBe('UnsupportedRecordType')
      }
    })

    it('does not fabricate a ref for an unavailable canonical record', async () => {
      await using fixture = await setup()
      fixture.linkEngagement()
      fixture.records.delete(recommendUri)
      const { body } = await fixture.query({
        url: 'https://good.com/recommend',
        canonicalUri: recommendUri,
      })
      expect(body).toEqual(unavailableResponse)
    })

    it('excludes an unavailable opted-in dependency while keeping order and alignment', async () => {
      await using fixture = await setup()
      fixture.linkEngagement()
      fixture.records.delete(itemUri)
      const { body } = await fixture.query({
        url: galleryUrl,
        canonicalUri: galleryUri,
      })
      expectPersisted(body.associatedRefs, body.associatedRecords, [galleryUri])
    })
  })

  describe('Standard.site record lookups', () => {
    test.each(formats(docUri, docUrl))(
      'a document request makes two record lookups and keeps its outputs (%s)',
      async (_, query) => {
        await using fixture = await setup()
        const { status, body } = await fixture.query(query)
        expect(status).toBe(200)
        expect(fixture.spies.lookup).toHaveBeenCalledTimes(2)
        expect(fixture.lookedUp()).toEqual([docUri, pubUri])
        expect(body.view?.external).toMatchObject({ title: 'Article' })
        expect(app.bsky.embed.external.viewArticle.$matches(body.data)).toBe(
          true,
        )
        expect(uriList(body.associatedRefs)).toEqual([docUri, pubUri])
      },
    )

    it('legacy [document, publication] input still hydrates only the document root', async () => {
      await using fixture = await setup()
      const { body } = await fixture.query({
        url: docUrl,
        uris: [docUri, pubUri],
      })
      expect(fixture.roots()).toEqual([[docUri]])
      expect(fixture.spies.lookup).toHaveBeenCalledTimes(2)
      expect(uriList(body.associatedRefs)).toEqual([docUri, pubUri])
    })

    it('an explicit publication makes one record lookup', async () => {
      await using fixture = await setup()
      await fixture.query({
        url: 'https://example.com/blog',
        canonicalUri: pubUri,
      })
      expect(fixture.spies.lookup).toHaveBeenCalledTimes(1)
    })

    it('keeps the document as unverified output when its publication lookup fails', async () => {
      await using fixture = await setup()
      fixture.failing.add(pubUri)
      const { status, body } = await fixture.query({
        url: docUrl,
        canonicalUri: docUri,
      })
      expect(status).toBe(200)
      expect(body.data).toBeUndefined()
      expect(body.view).toBeUndefined()
      expect(body.associatedRefs).toBeUndefined()
      expect(uriList(body.unverifiedAssociatedRefs)).toEqual([docUri])
    })
  })

  describe('best-effort dependencies', () => {
    const failure = () => new ConnectError('unavailable', Code.Unavailable)

    test.each(formats(docUri, docUrl))(
      'returns article data when counts and social pages fail (%s)',
      async (_, query) => {
        await using fixture = await setup()
        using _counts = vi
          .spyOn(fixture.dataplane, 'getAtmosphereBacklinkCounts')
          .mockRejectedValue(failure())
        using _pages = vi
          .spyOn(fixture.dataplane, 'getAtmosphereBacklinks')
          .mockRejectedValue(failure())
        const { status, body } = await fixture.query(query)
        expect(status).toBe(200)
        expect(body.view?.external).toMatchObject({ title: 'Article' })
        expect(app.bsky.embed.external.viewArticle.$matches(body.data)).toBe(
          true,
        )
        expect(body.data).toMatchObject({
          title: 'Article',
          publisher: { title: 'Publication' },
        })
        expect(body.data).not.toHaveProperty('likeCount')
        expect(uriList(body.associatedRefs)).toEqual([docUri, pubUri])
        expect(body.unverifiedAssociatedRefs).toBeUndefined()
      },
    )

    test.each(formats(pubUri, 'https://example.com/blog'))(
      'returns publication data when counts and social pages fail (%s)',
      async (_, query) => {
        await using fixture = await setup()
        using _counts = vi
          .spyOn(fixture.dataplane, 'getAtmosphereBacklinkCounts')
          .mockRejectedValue(failure())
        using _pages = vi
          .spyOn(fixture.dataplane, 'getAtmosphereBacklinks')
          .mockRejectedValue(failure())
        const { status, body } = await fixture.query(query)
        expect(status).toBe(200)
        expect(
          app.bsky.embed.external.viewArticlePublication.$matches(body.data),
        ).toBe(true)
        expect(uriList(body.associatedRefs)).toEqual([pubUri])
      },
    )

    it('returns an empty gallery when its item page lookup fails', async () => {
      await using fixture = await setup()
      using _pages = vi
        .spyOn(fixture.dataplane, 'getAtmosphereBacklinks')
        .mockRejectedValue(failure())
      const { status, body } = await fixture.query({
        url: galleryUrl,
        canonicalUri: galleryUri,
      })
      expect(status).toBe(200)
      expect(app.bsky.embed.external.viewGallery.$matches(body.data)).toBe(true)
      expect(body.data).toMatchObject({ items: [] })
      expect(uriList(body.associatedRefs)).toEqual([galleryUri])
      expect(body.unverifiedAssociatedRefs).toBeUndefined()
    })

    it('returns an empty gallery when photo hydration fails', async () => {
      await using fixture = await setup()
      fixture.failing.add(photoUri)
      const { status, body } = await fixture.query({
        url: galleryUrl,
        canonicalUri: galleryUri,
      })
      expect(status).toBe(200)
      expect(app.bsky.embed.external.viewGallery.$matches(body.data)).toBe(true)
      expect(body.data).toMatchObject({ items: [] })
      expect(uriList(body.associatedRefs)?.[0]).toBe(galleryUri)
      expect(uriList(body.associatedRefs)).not.toContain(photoUri)
    })

    it('still returns only unverified output for an invalid URL when metadata fails', async () => {
      await using fixture = await setup()
      using _counts = vi
        .spyOn(fixture.dataplane, 'getAtmosphereBacklinkCounts')
        .mockRejectedValue(failure())
      using _pages = vi
        .spyOn(fixture.dataplane, 'getAtmosphereBacklinks')
        .mockRejectedValue(failure())
      const { status, body } = await fixture.query({
        url: 'https://example.com/blog/other',
        canonicalUri: docUri,
      })
      expect(status).toBe(200)
      expect(body.unverifiedAssociatedRefs?.[0].uri).toBe(docUri)
      expect(body.data).toBeUndefined()
      expect(body.view).toBeUndefined()
      expect(body.associatedRefs).toBeUndefined()
      expect(fixture.spies.data).not.toHaveBeenCalled()
      expect(fixture.spies.legacy).not.toHaveBeenCalled()
    })
  })

  describe('generic records', () => {
    it('returns gallery data with dependencies, normal associations, and no legacy view', async () => {
      await using fixture = await setup()
      const { status, body } = await fixture.query({
        url: galleryUrl,
        canonicalUri: galleryUri,
      })
      expect(status).toBe(200)
      expect(body.view).toBeUndefined()
      expect(fixture.spies.legacy).not.toHaveBeenCalled()
      expect(app.bsky.embed.external.viewGallery.$matches(body.data)).toBe(true)
      expect(body.data).toMatchObject({
        items: [{ alt: 'A photo' }],
      })
      expect(uriList(body.associatedRefs)).toEqual([
        galleryUri,
        itemUri,
        photoUri,
      ])
      expect(body.associatedRecords).toHaveLength(3)
      expect(body.unverifiedAssociatedRefs).toBeUndefined()
    })

    it('returns livestream data on a wildcard-trusted host', async () => {
      await using fixture = await setup(['*.good.com'])
      fixture.records.set(liveUri, {
        ...fixture.records.get(liveUri)!,
        canonicalUrl: 'https://sub.good.com/live',
      })
      const { body } = await fixture.query({
        url: 'https://sub.good.com/live',
        canonicalUri: liveUri,
      })
      expect(app.bsky.embed.external.viewLivestream.$matches(body.data)).toBe(
        true,
      )
      expect(body.view).toBeUndefined()
      expect(fixture.spies.legacy).not.toHaveBeenCalled()
    })

    test.each([
      ['an unlisted host', ['good.com'], galleryUrl],
      [
        'a different gallery DID',
        safeDomains,
        'https://grain.social/profile/did:plc:victim/gallery/gallery',
      ],
      [
        'a URL-encoded different gallery DID',
        safeDomains,
        'https://grain.social/profile/did%3Aplc%3Avictim/gallery/gallery',
      ],
      [
        'a different gallery rkey',
        safeDomains,
        'https://grain.social/profile/alice.test/gallery/other',
      ],
      [
        'a gallery rkey prefix',
        safeDomains,
        'https://grain.social/profile/alice.test/gallery/gallery-other',
      ],
      [
        'an allowlisted non-Grain host',
        safeDomains,
        'https://good.com/gallery',
      ],
      ['a wildcard apex', ['*.grain.social'], galleryUrl],
      [
        'plain HTTP',
        safeDomains,
        'http://grain.social/profile/alice.test/gallery/gallery',
      ],
      ['an empty allowlist', [], galleryUrl],
    ] as [string, string[], string][])(
      'returns unverified output without building views for %s',
      async (_, domains, url) => {
        await using fixture = await setup(domains)
        const { status, body } = await fixture.query({
          url,
          canonicalUri: galleryUri,
        })
        expect(status).toBe(200)
        expect(uriList(body.unverifiedAssociatedRefs)).toEqual([
          galleryUri,
          itemUri,
          photoUri,
        ])
        expect(body.unverifiedAssociatedRecords).toHaveLength(3)
        expect(body.associatedRefs).toBeUndefined()
        expect(body.associatedRecords).toBeUndefined()
        expect(body.data).toBeUndefined()
        expect(body.view).toBeUndefined()
        expect(fixture.spies.data).not.toHaveBeenCalled()
        expect(fixture.spies.legacy).not.toHaveBeenCalled()
      },
    )

    it('requires both a matching livestream URL and an allowlisted request host', async () => {
      await using fixture = await setup(['evil.com'])
      const mismatch = await fixture.query({
        url: 'https://evil.com/live',
        canonicalUri: liveUri,
      })
      expect(mismatch.body.data).toBeUndefined()
      expect(mismatch.body.unverifiedAssociatedRefs).toBeDefined()
      const untrusted = await fixture.query({
        url: 'https://good.com/author',
        canonicalUri: liveUri,
      })
      expect(untrusted.body.data).toBeUndefined()
      expect(untrusted.body.unverifiedAssociatedRefs).toBeDefined()
      expect(fixture.spies.data).not.toHaveBeenCalled()
    })

    it('rejects an unregistered record type even on an allowlisted URL', async () => {
      await using fixture = await setup()
      const { status, body } = await fixture.query({
        url: 'https://good.com/post',
        canonicalUri: postUri,
      })
      expect(status).toBe(200)
      expect(body.data).toBeUndefined()
      expect(body.view).toBeUndefined()
      expect(body.associatedRefs).toBeUndefined()
      expect(uriList(body.unverifiedAssociatedRefs)).toEqual([postUri])
      expect(body.validationErrors).toEqual([
        { code: 'UnsupportedRecordType', message: expect.any(String) },
      ])
      expect(fixture.spies.legacy).not.toHaveBeenCalled()
      expect(fixture.spies.data).not.toHaveBeenCalled()
    })

    it('explains a missing canonical record without fabricating refs', async () => {
      await using fixture = await setup()
      const { body } = await fixture.query({
        url: galleryUrl,
        canonicalUri: atUri(author, grainGallery.$type, 'nope'),
      })
      expect(body).toEqual(unavailableResponse)
    })

    it('does not distinguish a taken-down record from an unavailable record', async () => {
      await using fixture = await setup()
      fixture.takenDown.add(galleryUri)
      const { body } = await fixture.query({
        url: galleryUrl,
        canonicalUri: galleryUri,
      })
      expect(body).toEqual(unavailableResponse)
    })

    test.each([
      ['verified', docUrl],
      ['unverified', 'https://example.com/blog/different'],
    ])(
      'does not distinguish a %s record by a blocked author from an unavailable record',
      async (_, url) => {
        await using fixture = await setup()
        const query = () => fixture.query({ url, canonicalUri: docUri }, true)
        expect((await query()).body).not.toEqual(unavailableResponse)
        fixture.blocking.add(author)
        expect((await query()).body).toEqual(unavailableResponse)
      },
    )

    it('does not distinguish a blocked publication from a missing one', async () => {
      await using fixture = await setup()
      const other = 'did:plc:other'
      const otherPubUri = atUri(other, site.standard.publication.$type, 'pub')
      fixture.records.set(otherPubUri, fixture.records.get(pubUri)!)
      fixture.records.set(docUri, {
        ...fixture.records.get(docUri)!,
        site: otherPubUri,
      })
      const query = async () =>
        (await fixture.query({ url: docUrl, canonicalUri: docUri }, true)).body
      expect((await query()).view).toBeDefined()

      fixture.blocking.add(other)
      const blocked = await query()
      fixture.blocking.delete(other)
      fixture.records.delete(otherPubUri)
      const missing = await query()
      expect(blocked).toEqual(missing)
      expect(blocked.validationErrors).toEqual(
        unavailableResponse.validationErrors,
      )
      expect(blocked.view).toBeUndefined()
    })

    it('does not expose the takedown label on an unavailable record', async () => {
      await using fixture = await setup()
      fixture.labels.push({
        src: labeler,
        uri: galleryUri,
        val: '!takedown',
        cts: publishedAt,
      })
      const { body } = await fixture.query({
        url: galleryUrl,
        canonicalUri: galleryUri,
      })
      expect(body).toEqual(unavailableResponse)
    })
  })
})

function fixtureRecord(
  fixture: { records: Map<AtUriString, TypedLexMap> },
  uri: AtUriString,
) {
  return JSON.parse(lexStringify(fixture.records.get(uri)!))
}
