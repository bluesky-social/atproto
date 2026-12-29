import { once } from 'node:events'
import { createServer as createHttpServer } from 'node:http'
import { createPromiseClient, createRouterTransport } from '@connectrpc/connect'
import { describe, expect, it, test, vi } from 'vitest'
import {
  type AtUriString,
  type TypedLexMap,
  type UriString,
  atUri,
  lexStringify,
  parseCid,
} from '@atproto/lex'
import { createServer } from '@atproto/xrpc-server'
import registerAuthorFeed from '../src/api/app/bsky/feed/getAuthorFeed.js'
import registerPosts from '../src/api/app/bsky/feed/getPosts.js'
import type { AppContext } from '../src/context.js'
import { Gate } from '../src/feature-gates/gates.js'
import { FeatureGatesClient } from '../src/feature-gates/index.js'
import { Hydrator } from '../src/hydration/hydrator.js'
import { ImageUriBuilder } from '../src/image/uri.js'
import { app, com, place, site, social } from '../src/lexicons/index.js'
import { Service } from '../src/proto/bsky_connect.js'
import { RecordLookupStatus } from '../src/proto/bsky_pb.js'
import { Views } from '../src/views/index.js'
import { VideoUriBuilder } from '../src/views/util.js'

const author = 'did:plc:author'
const publisher = 'did:plc:publisher'
const labeler = 'did:plc:labeler'
const viewer = 'did:plc:viewer'
const cid = 'bafyreie5sviu7eeu3vf6n3lrlmqef2vdlwmgzd6zpolov56agdxtshdpda'
const otherCid = 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'
const blobCid = 'bafkreigh2akiscaildc5tww2o3w4g5ucuzji75ltsiqg2wfswnns66cinu'
const createdAt = '2026-10-01T00:00:00.000Z'
const nativeFetch = globalThis.fetch
const docUri = atUri(author, site.standard.document.$type, 'article')
const pubUri = atUri(publisher, site.standard.publication.$type, 'publication')
const galleryUri = atUri(author, social.grain.gallery.$type, 'gallery')
const galleryUrl = `https://grain.social/profile/${author}/gallery/gallery`
const itemUri = atUri(author, social.grain.gallery.item.$type, 'item')
const photoUri = atUri(author, social.grain.photo.$type, 'photo')
const liveUri = atUri(author, place.stream.livestream.$type, 'live')
const articleUrl = 'https://example.com/blog/article'
const publicationUrl = 'https://example.com/blog'
const blob = {
  $type: 'blob' as const,
  ref: parseCid(blobCid),
  mimeType: 'image/jpeg',
  size: 12,
}
const authoredThumb = { ...blob, ref: parseCid(otherCid) }
const image = (preset: string, did = author, imageCid = blobCid) =>
  `https://images.example.com/${preset}/plain/${did}/${imageCid}`
const ref = (uri: AtUriString, version = cid) => ({ uri, cid: version })
const versionKey = (uri: string, version: string) => `${uri}|${version}`
const backlinkKey = (uri: string, collection: string) => `${uri}|${collection}`
const document = (title = 'Article') =>
  site.standard.document.$build({
    site: pubUri,
    path: '/article',
    title,
    description: 'Article description',
    publishedAt: createdAt,
    updatedAt: createdAt,
    coverImage: blob,
    textContent: 'word '.repeat(201),
  })

async function setup(domains = ['stream.example.com', 'grain.social']) {
  await using stack = new AsyncDisposableStack()
  const records = new Map<AtUriString, TypedLexMap>()
  const versions = new Map<string, TypedLexMap>()
  const latestCids = new Map<AtUriString, string>()
  const takenDown = new Set<string>()
  const labels: com.atproto.label.defs.Label[] = []
  const backlinks = new Map<string, AtUriString[]>()
  const viewerInteractions = new Map<AtUriString, AtUriString>()
  const exactLookups: { uri: string; cid: string }[] = []
  const latestLookups: string[] = []
  const webpageLookups: string[][] = []
  /** Saved declarations by URL; unlisted URLs have no observation. */
  const webpageAssociations = new Map<string, string[]>()
  const feedUris: AtUriString[] = []
  const put = (uri: AtUriString, record: TypedLexMap, version = cid) => {
    versions.set(versionKey(uri, version), record)
    records.set(uri, record)
    latestCids.set(uri, version)
  }
  put(docUri, document())
  put(
    pubUri,
    site.standard.publication.$build({
      name: 'Publication',
      description: 'Publication description',
      url: publicationUrl,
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
  put(galleryUri, social.grain.gallery.$build({ title: 'Gallery', createdAt }))
  put(
    itemUri,
    social.grain.gallery.item.$build({
      gallery: galleryUri,
      item: photoUri,
      position: 0,
      createdAt,
    }),
  )
  put(
    photoUri,
    social.grain.photo.$build({ photo: blob, alt: 'A gallery photo' }),
  )
  backlinks.set(backlinkKey(galleryUri, social.grain.gallery.item.$type), [
    itemUri,
  ])
  put(
    liveUri,
    place.stream.livestream.$build({
      title: 'Livestream',
      url: 'https://stream.example.com/play',
      canonicalUrl: 'https://stream.example.com/author',
      createdAt,
      endedAt: createdAt,
      thumb: blob,
    }),
  )

  const seedPreviews = () => {
    const recommenders: string[] = []
    const subscribers: string[] = []
    for (let i = 0; i < 5; i++) {
      const recommender = `did:plc:recommender${i}` as const
      const subscriber = `did:plc:subscriber${i}` as const
      recommenders.push(recommender)
      subscribers.push(subscriber)
      const recommendUri = atUri(
        recommender,
        site.standard.graph.recommend.$type,
        'r',
      )
      const subscriptionUri = atUri(
        subscriber,
        site.standard.graph.subscription.$type,
        's',
      )
      put(
        recommendUri,
        site.standard.graph.recommend.$build({ document: docUri, createdAt }),
      )
      put(
        subscriptionUri,
        site.standard.graph.subscription.$build({
          publication: pubUri,
          createdAt,
        }),
      )
      for (const [target, collection, uri] of [
        [docUri, site.standard.graph.recommend.$type, recommendUri],
        [pubUri, site.standard.graph.subscription.$type, subscriptionUri],
      ] as const) {
        const key = backlinkKey(target, collection)
        backlinks.set(key, [...(backlinks.get(key) ?? []), uri])
      }
    }
    return { recommenders, subscribers }
  }
  const post = (
    key: string,
    refs: { uri: AtUriString; cid: string }[],
    url: UriString = articleUrl,
    nested = false,
  ) => {
    const uri = atUri(author, app.bsky.feed.post.$type, key)
    const external = app.bsky.embed.external.$build({
      external: {
        uri: url,
        title: 'Authored title',
        description: 'Authored description',
        thumb: authoredThumb,
        associatedRefs: refs,
      },
    })
    let embed: app.bsky.feed.post.Main['embed'] = external
    if (nested) {
      const quoted = atUri(author, app.bsky.feed.post.$type, 'quoted')
      put(quoted, app.bsky.feed.post.$build({ text: 'Quoted post', createdAt }))
      embed = app.bsky.embed.recordWithMedia.$build({
        record: app.bsky.embed.record.$build({ record: ref(quoted) }),
        media: external,
      })
    }
    put(uri, app.bsky.feed.post.$build({ text: key, createdAt, embed }))
    return uri
  }
  const lookup = (
    uri: string,
    version: string,
    record: TypedLexMap | undefined,
  ) => ({
    ref: { uri, cid: version },
    status: takenDown.has(uri)
      ? RecordLookupStatus.TAKEN_DOWN
      : record
        ? RecordLookupStatus.FOUND
        : RecordLookupStatus.NOT_FOUND,
    record: record
      ? { cid: version, record: Buffer.from(lexStringify(record)) }
      : undefined,
  })
  const dataplane = createPromiseClient(
    Service,
    createRouterTransport(({ service }) => {
      service(Service, {
        getPostRecords: ({ uris }) => ({
          records: uris.map((uri) => ({
            cid,
            record: records.has(uri as AtUriString)
              ? Buffer.from(lexStringify(records.get(uri as AtUriString)!))
              : new Uint8Array(),
          })),
          meta: uris.map(() => ({})),
        }),
        getInteractionCounts: () => ({}),
        getLikesByActorAndSubjects: ({ refs }) => ({
          uris: refs.map(() => ''),
        }),
        getRepostsByActorAndSubjects: ({ refs }) => ({
          uris: refs.map(() => ''),
        }),
        getBookmarksByActorAndSubjects: () => ({}),
        getThreadMutesOnSubjects: ({ threadRoots }) => ({
          muted: threadRoots.map(() => false),
        }),
        getBlockExistence: ({ pairs }) => ({ blocks: pairs.map(() => ({})) }),
        getWebpageAssociations: ({ urls }) => {
          webpageLookups.push(urls)
          return {
            associations: urls.map((url) => {
              const uris = webpageAssociations.get(url)
              return { url, found: uris !== undefined, uris }
            }),
          }
        },
        getRecordsByRef: ({ refs }) => {
          exactLookups.push(...refs.map(({ uri, cid }) => ({ uri, cid })))
          return {
            results: refs.map(({ uri, cid }) =>
              lookup(uri, cid, versions.get(versionKey(uri, cid))),
            ),
          }
        },
        getRecordsByURI: ({ uris }) => {
          latestLookups.push(...uris)
          return {
            results: uris.map((uri) =>
              lookup(
                uri,
                latestCids.get(uri as AtUriString) ?? cid,
                records.get(uri as AtUriString),
              ),
            ),
          }
        },
        getAtmosphereBacklinkCounts: ({ targetUris }) => ({
          results: targetUris.map((targetUri) => ({
            targetUri,
            counts: {
              [site.standard.graph.recommend.$type]: 17n,
              [site.standard.graph.subscription.$type]: 23n,
              [social.grain.favorite.$type]: 9n,
            },
          })),
        }),
        getAtmosphereBacklinks: ({ targetUri, collection, limit }) => {
          return {
            backlinks: (backlinks.get(backlinkKey(targetUri, collection)) ?? [])
              .slice(0, limit)
              .map((uri) => ({ uri })),
          }
        },
        getAtmosphereBacklinksByActor: ({
          targetUris,
          actorDid,
          collection,
        }) => ({
          results: targetUris.map((targetUri) => {
            const interaction = viewerInteractions.get(targetUri as AtUriString)
            return {
              targetUri,
              uris:
                actorDid === viewer && interaction?.includes(`/${collection}/`)
                  ? [interaction]
                  : [],
            }
          }),
        }),
        getActors: ({ dids }) => ({
          actors: dids.map(() => ({ exists: true, handle: 'reader.test' })),
        }),
        getRelationships: ({ targetDids }) => ({
          relationships: targetDids.map(() => ({})),
        }),
        getLabels: () => ({
          labels: labels.map((label) => Buffer.from(lexStringify(label))),
        }),
        getAuthorFeed: () => ({ items: feedUris.map((uri) => ({ uri, cid })) }),
      })
    }),
  )
  const featureGatesClient = new FeatureGatesClient({})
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
    externalRecordsSafeDomains: domains,
  })
  const authenticate: ReturnType<
    AppContext['authVerifier']['standardReadOptional']
  > = async ({ req }) =>
    req.headers.authorization === 'Bearer viewer'
      ? { credentials: { type: 'standard', iss: viewer, aud: author } }
      : { credentials: { type: 'none', iss: null } }
  const ctx = {
    cfg: { externalRecordsSafeDomains: domains },
    dataplane,
    hydrator,
    views,
    featureGatesClient,
    reqLabelers: () => ({ dids: [labeler], redact: new Set([labeler]) }),
    authVerifier: {
      standardReadOptional: () => authenticate,
      standardReadOrModServiceOptional: () => authenticate,
      parseCreds: ({ credentials }) => ({
        viewer: credentials.type === 'standard' ? credentials.iss : null,
        includeTakedowns: false,
        include3pBlocks: false,
        canPerformTakedown: false,
        isModService: false,
        skipViewerBlocks: false,
      }),
    } satisfies Pick<
      AppContext['authVerifier'],
      'standardReadOptional' | 'standardReadOrModServiceOptional' | 'parseCreds'
    >,
  } as unknown as AppContext
  const xrpc = createServer([], { validateResponse: true })
  registerPosts(xrpc, ctx)
  registerAuthorFeed(xrpc, ctx)
  const server = stack.use(createHttpServer(xrpc.router))
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const address = server.address()
  if (!address || typeof address === 'string')
    throw new Error('Missing listen address')
  const request = async (
    method: string,
    params: [string, string][],
    authenticated = false,
  ) => {
    const url = new URL(`http://127.0.0.1:${address.port}/xrpc/${method}`)
    for (const [key, value] of params) url.searchParams.append(key, value)
    const response = await nativeFetch(url, {
      headers: authenticated ? { authorization: 'Bearer viewer' } : {},
    })
    const body = await response.json()
    expect(response.status).toBe(200)
    return body
  }
  const resources = stack.move()
  return {
    records,
    versions,
    takenDown,
    labels,
    viewerInteractions,
    put,
    post,
    seedPreviews,
    exactLookups,
    latestLookups,
    webpageLookups,
    webpageAssociations,
    featureGatesClient,
    feedUris,
    posts: async (uris: AtUriString[], authenticated = false) => {
      const body = await request(
        app.bsky.feed.getPosts.$lxm,
        uris.map((uri) => ['uris', uri]),
        authenticated,
      )
      return body as app.bsky.feed.getPosts.$OutputBody
    },
    feed: async (authenticated = false) => {
      const body = await request(
        app.bsky.feed.getAuthorFeed.$lxm,
        [['actor', author]],
        authenticated,
      )
      return body as app.bsky.feed.getAuthorFeed.$OutputBody
    },
    async [Symbol.asyncDispose]() {
      await resources.disposeAsync()
    },
  }
}

function externalView(post: app.bsky.feed.defs.PostView) {
  const embed = post.embed
  if (!embed) throw new Error('Expected an embed')
  if (app.bsky.embed.external.view.$isTypeOf(embed)) return embed
  if (
    app.bsky.embed.recordWithMedia.view.$isTypeOf(embed) &&
    app.bsky.embed.external.view.$isTypeOf(embed.media)
  )
    return embed.media
  throw new Error('Expected an external embed')
}

const authoredCard = {
  uri: articleUrl,
  title: 'Authored title',
  description: 'Authored description',
  thumb: image('feed_thumbnail', author, otherCid),
}

describe('feed external modality views over HTTP', () => {
  it('batches webpage association lookups only for roots that require them', async () => {
    await using fixture = await setup()
    const liveUrl = 'https://stream.example.com/author'
    const nestedUrl = `${articleUrl}/section`
    const uris = [
      fixture.post('article', [ref(docUri)], articleUrl),
      fixture.post('duplicate', [ref(docUri)], articleUrl),
      fixture.post('nested', [ref(docUri)], nestedUrl, true),
      fixture.post('gallery', [ref(galleryUri)], galleryUrl),
      fixture.post('live', [ref(liveUri)], liveUrl),
    ]
    const { posts } = await fixture.posts(uris)
    expect(posts).toHaveLength(uris.length)
    expect(fixture.webpageLookups).toEqual([[articleUrl, nestedUrl, liveUrl]])
  })

  it('skips webpage association lookups when the kill switch is on', async () => {
    await using fixture = await setup()
    using _scope = vi
      .spyOn(fixture.featureGatesClient, 'scope')
      .mockReturnValue({
        Gate,
        checkGate: (gate) => gate === Gate.WebpageAssociationsDisable,
        checkGates: () => new Map(),
      })
    // A saved mismatch would otherwise suppress enrichment.
    fixture.webpageAssociations.set(articleUrl, [])
    const uri = fixture.post('article', [ref(docUri)], articleUrl)
    const { posts } = await fixture.posts([uri])
    expect(fixture.webpageLookups).toEqual([])
    expect(
      app.bsky.embed.external.viewArticle.$matches(externalView(posts[0]).data),
    ).toBe(true)
  })

  test.each([
    { note: 'no saved observation', uris: undefined, enriched: true },
    { note: 'a declaration of the record', uris: [docUri], enriched: true },
    { note: 'a successful empty observation', uris: [], enriched: false },
    {
      note: 'a declaration of another record',
      uris: [atUri(publisher, site.standard.document.$type, 'real')],
      enriched: false,
    },
  ])(
    'renders article enrichment for $note: $enriched',
    async ({ uris, enriched }) => {
      await using fixture = await setup()
      if (uris) fixture.webpageAssociations.set(articleUrl, uris)
      const uri = fixture.post('article', [ref(docUri)], articleUrl)
      const { posts } = await fixture.posts([uri])
      const embed = externalView(posts[0])
      if (enriched) {
        expect(embed.external).toMatchObject({ title: 'Article' })
        expect(app.bsky.embed.external.viewArticle.$matches(embed.data)).toBe(
          true,
        )
      } else {
        expect(embed.external).toMatchObject(authoredCard)
        expect(embed.data).toBeUndefined()
      }
    },
  )

  it('hydrates article metadata, the publisher theme, counts and three real subscriber previews', async () => {
    await using fixture = await setup()
    const { subscribers } = fixture.seedPreviews()
    const uri = fixture.post('article', [ref(docUri), ref(pubUri)])
    const { posts } = await fixture.posts([uri])
    expect(posts).toHaveLength(1)
    const embed = externalView(posts[0])
    expect(embed.external).toMatchObject({
      ...authoredCard,
      title: 'Article',
      description: 'Article description',
    })
    const data = app.bsky.embed.external.viewArticle.$validate(embed.data)
    expect(data).toMatchObject({
      uri: articleUrl,
      title: 'Article',
      description: 'Article description',
      createdAt,
      updatedAt: createdAt,
      readingTime: 2,
      image: image('feed_thumbnail'),
      likeCount: 17,
      publisher: {
        title: 'Publication',
        description: 'Publication description',
        uri: publicationUrl,
        logo: image('avatar', publisher),
        subscriptionCount: 23,
        theme: {
          background: '#000fff',
          foreground: '#ff8000',
          accent: '#000000',
          accentForeground: '#ffffff',
        },
      },
    })
    expect(data).not.toHaveProperty('likers')
    expect(data.publisher?.subscribers?.map((profile) => profile.did)).toEqual(
      subscribers.slice(0, 3),
    )
    expect(
      data.publisher?.subscribers?.every(
        (profile) => profile.handle === 'reader.test',
      ),
    ).toBe(true)
    expect(fixture.latestLookups).toContain(pubUri)
    expect(data.image).not.toBe(embed.external.thumb)
  })

  it('hydrates authenticated article and gallery likes and publisher subscription without arbitrary likers', async () => {
    await using fixture = await setup()
    const { subscribers } = fixture.seedPreviews()
    const articleLike = atUri(
      viewer,
      site.standard.graph.recommend.$type,
      'like',
    )
    const galleryLike = atUri(viewer, social.grain.favorite.$type, 'like')
    const subscription = atUri(
      viewer,
      site.standard.graph.subscription.$type,
      'subscription',
    )
    fixture.viewerInteractions.set(docUri, articleLike)
    fixture.viewerInteractions.set(galleryUri, galleryLike)
    fixture.viewerInteractions.set(pubUri, subscription)
    const uris = [
      fixture.post('liked-article', [ref(docUri)]),
      fixture.post('liked-gallery', [ref(galleryUri)], galleryUrl),
      fixture.post('subscribed-publication', [ref(pubUri)], publicationUrl),
    ]
    const { posts } = await fixture.posts(uris, true)
    const article = app.bsky.embed.external.viewArticle.$validate(
      externalView(posts[0]).data,
    )
    const gallery = app.bsky.embed.external.viewGallery.$validate(
      externalView(posts[1]).data,
    )
    const publication =
      app.bsky.embed.external.viewArticlePublication.$validate(
        externalView(posts[2]).data,
      )
    expect(article).toMatchObject({
      likeCount: 17,
      viewer: { like: articleLike },
      publisher: { subscriptionCount: 23, viewer: { subscription } },
    })
    expect(gallery).toMatchObject({
      likeCount: 9,
      viewer: { like: galleryLike },
    })
    expect(publication).toMatchObject({
      subscriptionCount: 23,
      viewer: { subscription },
    })
    expect(publication.subscribers?.map((profile) => profile.did)).toEqual(
      subscribers.slice(0, 3),
    )
    for (const data of [article, gallery]) {
      expect(data).not.toHaveProperty('likers')
      expect(data.viewer).not.toHaveProperty('knownLikers')
      expect(data.viewer).not.toHaveProperty('knownLikerCount')
    }
    const { posts: anonymous } = await fixture.posts(uris)
    for (const post of anonymous) {
      expect(externalView(post).data).not.toHaveProperty('viewer')
    }
  })

  it('renders a standalone publication with hydrated subscribers and a legacy publication-first article pair', async () => {
    await using fixture = await setup()
    const { subscribers } = fixture.seedPreviews()
    const publication = fixture.post(
      'publication',
      [ref(pubUri)],
      publicationUrl,
    )
    const article = fixture.post('legacy-order', [ref(pubUri), ref(docUri)])
    const { posts } = await fixture.posts([publication, article])
    const data = app.bsky.embed.external.viewArticlePublication.$validate(
      externalView(posts[0]).data,
    )
    expect(data).toMatchObject({
      title: 'Publication',
      uri: publicationUrl,
      subscriptionCount: 23,
    })
    expect(data.subscribers?.map((profile) => profile.did)).toEqual(
      subscribers.slice(0, 3),
    )
    expect(externalView(posts[0]).external).toMatchObject({
      ...authoredCard,
      uri: publicationUrl,
      title: 'Publication',
      description: 'Publication description',
    })
    expect(
      app.bsky.embed.external.viewArticle.$matches(externalView(posts[1]).data),
    ).toBe(true)
  })

  it('hydrates gallery items and a deterministic ended livestream without replacing authored cards', async () => {
    await using fixture = await setup()
    const liveUrl = 'https://stream.example.com/author'
    const gallery = fixture.post('gallery', [ref(galleryUri)], galleryUrl)
    const live = fixture.post('live', [ref(liveUri)], liveUrl)
    const { posts } = await fixture.posts([gallery, live])
    const galleryView = externalView(posts[0])
    const data = app.bsky.embed.external.viewGallery.$validate(galleryView.data)
    expect(data).toMatchObject({
      title: 'Gallery',
      likeCount: 9,
      items: [
        {
          alt: 'A gallery photo',
          thumbnail: image('feed_thumbnail'),
          fullsize: image('feed_fullsize'),
        },
      ],
    })
    expect(data.items).toHaveLength(1)
    expect(data).not.toHaveProperty('likers')
    expect(fixture.latestLookups).toEqual(
      expect.arrayContaining([itemUri, photoUri]),
    )
    expect(galleryView.external).toMatchObject({
      ...authoredCard,
      uri: galleryUrl,
    })
    const liveView = externalView(posts[1])
    expect(
      app.bsky.embed.external.viewLivestream.$validate(liveView.data),
    ).toMatchObject({
      title: 'Livestream',
      uri: liveUrl,
      active: false,
      startedAt: createdAt,
      endedAt: createdAt,
      image: image('feed_thumbnail'),
    })
    expect(liveView.external).toMatchObject({ ...authoredCard, uri: liveUrl })
  })

  it('retains two CID-pinned article versions while deriving the latest publisher dependency', async () => {
    await using fixture = await setup()
    fixture.put(docUri, {
      ...document(),
      labels: com.atproto.label.defs.selfLabels.$build({
        values: [{ val: 'old-version' }],
      }),
    })
    fixture.put(
      docUri,
      {
        ...document('New article'),
        labels: com.atproto.label.defs.selfLabels.$build({
          values: [{ val: 'new-version' }],
        }),
      },
      otherCid,
    )
    fixture.put(
      pubUri,
      site.standard.publication.$build({
        name: 'Latest publisher',
        url: publicationUrl,
      }),
      otherCid,
    )
    const old = fixture.post('old', [ref(docUri), ref(pubUri)])
    const current = fixture.post('current', [
      ref(docUri, otherCid),
      ref(pubUri),
    ])
    const { posts } = await fixture.posts([old, current])
    const data = posts.map((post) =>
      app.bsky.embed.external.viewArticle.$validate(externalView(post).data),
    )
    expect(data.map((article) => article.title)).toEqual([
      'Article',
      'New article',
    ])
    expect(data[0].labels).toEqual([
      expect.objectContaining({ uri: docUri, cid, val: 'old-version' }),
    ])
    expect(data[1].labels).toEqual([
      expect.objectContaining({
        uri: docUri,
        cid: otherCid,
        val: 'new-version',
      }),
    ])
    for (const article of data) {
      expect(article.publisher?.title).toBe('Latest publisher')
      expect(article.publisher?.associatedRefs).toEqual([
        expect.objectContaining(ref(pubUri, otherCid)),
      ])
    }
    expect(data[0].associatedRefs?.[0]).toMatchObject(ref(docUri))
    expect(data[1].associatedRefs?.[0]).toMatchObject(ref(docUri, otherCid))
    expect(fixture.exactLookups).toEqual(
      expect.arrayContaining([ref(docUri), ref(docUri, otherCid)]),
    )
    expect(fixture.latestLookups).not.toContain(docUri)
  })

  describe.each([
    {
      recordUri: docUri,
      baseUrl: articleUrl,
      title: 'Article',
      description: 'Article description',
      schema: app.bsky.embed.external.viewArticle,
    },
    {
      recordUri: pubUri,
      baseUrl: publicationUrl,
      title: 'Publication',
      description: 'Publication description',
      schema: app.bsky.embed.external.viewArticlePublication,
    },
  ] as const)(
    '$recordUri URL prefixes',
    ({ recordUri, baseUrl, title, description, schema }) => {
      test.each([
        { route: 'posts', nested: false },
        { route: 'posts', nested: true },
        { route: 'author feed', nested: false },
        { route: 'author feed', nested: true },
      ])(
        'accepts custom-domain subpaths on $route (record-with-media: $nested)',
        async ({ route, nested }) => {
          await using fixture = await setup()
          const url: UriString = `${baseUrl}/l-quote/2.1_197-2.1_226#2.1_197`
          const uri = fixture.post('subpath', [ref(recordUri)], url, nested)
          fixture.feedUris.push(uri)
          const posts =
            route === 'posts'
              ? (await fixture.posts([uri], true)).posts
              : (await fixture.feed(true)).feed.map((item) => item.post)
          expect(posts).toHaveLength(1)
          const embed = externalView(posts[0])
          expect(embed.external).toMatchObject({ uri: url, title, description })
          const data = schema.$validate(embed.data)
          expect(data.title).toBe(title)
          expect(data.associatedRefs?.[0]).toMatchObject(ref(recordUri))
          expect(fixture.exactLookups).toContainEqual(ref(recordUri))
          expect(fixture.latestLookups).not.toContain(recordUri)
        },
      )
    },
  )

  it('enriches saved subpaths for anonymous viewers', async () => {
    await using fixture = await setup()
    const url = `${articleUrl}/l-quote/123`
    const uri = fixture.post('anonymous-subpath', [ref(docUri)], url)
    const { posts } = await fixture.posts([uri])
    const embed = externalView(posts[0])
    expect(embed.external).toMatchObject({ uri: url, title: 'Article' })
    expect(app.bsky.embed.external.viewArticle.$matches(embed.data)).toBe(true)
  })

  test.each([
    [docUri, `${articleUrl}-other/extra`],
    [docUri, 'https://example.com.evil.test/blog/article/extra'],
    [pubUri, `${publicationUrl}-other/article`],
    [galleryUri, 'https://evil.example/gallery'],
    [galleryUri, 'https://stream.example.com/gallery'],
    [galleryUri, 'https://grain.social/profile/alice.test/gallery/other'],
    [galleryUri, 'https://grain.social/profile/did:plc:victim/gallery/gallery'],
    [
      galleryUri,
      'https://grain.social/profile/did%3Aplc%3Avictim/gallery/gallery',
    ],
    [
      galleryUri,
      'https://grain.social/profile/alice.test/gallery/gallery-other',
    ],
    [liveUri, 'https://evil.example/live'],
    [liveUri, 'https://grain.social/author'],
    [liveUri, 'https://stream.example.com/author-other'],
  ] as const)(
    'keeps the authored card when %s does not back %s',
    async (recordUri, url) => {
      await using fixture = await setup()
      const uri = fixture.post('mismatched-url', [ref(recordUri)], url)
      const { posts } = await fixture.posts([uri], true)
      const embed = externalView(posts[0])
      expect(embed.external).toMatchObject({ ...authoredCard, uri: url })
      expect(embed.data).toBeUndefined()
    },
  )

  it('requires configured safe domains for non-Standard.site feed embeds', async () => {
    await using fixture = await setup([])
    const uris = [
      fixture.post('gallery', [ref(galleryUri)], galleryUrl),
      fixture.post('live', [ref(liveUri)], 'https://stream.example.com/author'),
    ]
    const { posts } = await fixture.posts(uris)
    expect(posts).toHaveLength(2)
    for (const post of posts) expect(externalView(post).data).toBeUndefined()
  })

  test.each([
    'missing root',
    'missing pinned version',
    'missing publisher',
    'URL mismatch',
    'invalid publication URL',
    'root takedown',
    'publisher takedown label',
  ])('keeps the authored card and omits data for %s', async (failure) => {
    await using fixture = await setup()
    if (failure === 'missing root') {
      fixture.versions.delete(versionKey(docUri, cid))
      fixture.records.delete(docUri)
    }
    if (failure === 'missing pinned version')
      fixture.versions.delete(versionKey(docUri, cid))
    if (failure === 'missing publisher') fixture.records.delete(pubUri)
    if (failure === 'invalid publication URL')
      fixture.records.set(
        pubUri,
        site.standard.publication.$build({
          name: 'Bad publication',
          url: 'ftp://example.com/blog',
        }),
      )
    if (failure === 'root takedown') fixture.takenDown.add(docUri)
    if (failure === 'publisher takedown label')
      fixture.labels.push({
        src: labeler,
        uri: pubUri,
        val: '!takedown',
        cts: createdAt,
      })
    const url =
      failure === 'URL mismatch' ? 'https://example.com/other' : articleUrl
    const uri = fixture.post('unavailable', [ref(docUri), ref(pubUri)], url)
    const { posts } = await fixture.posts([uri])
    expect(posts).toHaveLength(1)
    const embed = externalView(posts[0])
    expect(embed.external).toMatchObject({ ...authoredCard, uri: url })
    expect(embed).not.toHaveProperty('data')
    expect(fixture.exactLookups).not.toContainEqual(ref(pubUri))
  })

  it('does not let a discarded article ref replace an unavailable gallery root', async () => {
    await using fixture = await setup()
    fixture.versions.delete(versionKey(galleryUri, cid))
    const uri = fixture.post('ignored', [ref(galleryUri), ref(docUri)])
    const { posts } = await fixture.posts([uri])
    const embed = externalView(posts[0])
    expect(embed.external).toMatchObject(authoredCard)
    expect(embed).not.toHaveProperty('data')
    expect(fixture.exactLookups).toEqual([ref(galleryUri)])
    expect(fixture.latestLookups).not.toContain(docUri)
  })

  it('hydrates external data inside record-with-media on the HTTP author feed path', async () => {
    await using fixture = await setup()
    const { subscribers } = fixture.seedPreviews()
    fixture.feedUris.push(
      fixture.post('nested-media', [ref(docUri)], articleUrl, true),
    )
    const { feed } = await fixture.feed()
    expect(feed).toHaveLength(1)
    expect(
      app.bsky.embed.recordWithMedia.view.$matches(feed[0].post.embed),
    ).toBe(true)
    const embed = externalView(feed[0].post)
    expect(embed.external).toMatchObject({
      ...authoredCard,
      title: 'Article',
      description: 'Article description',
    })
    const data = app.bsky.embed.external.viewArticle.$validate(embed.data)
    expect(data.title).toBe('Article')
    expect(data).not.toHaveProperty('likers')
    expect(data.publisher?.subscribers?.map((profile) => profile.did)).toEqual(
      subscribers.slice(0, 3),
    )
  })
})
