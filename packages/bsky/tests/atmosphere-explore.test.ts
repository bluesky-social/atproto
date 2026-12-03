import { once } from 'node:events'
import { createServer as createHttpServer } from 'node:http'
import {
  Code,
  ConnectError,
  createPromiseClient,
  createRouterTransport,
} from '@connectrpc/connect'
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  test,
  vi,
} from 'vitest'
import {
  type AtUriString,
  Client,
  type DidString,
  type TypedLexMap,
  atUri,
  currentDatetimeString,
  lexStringify,
  parseCid,
  toDatetimeString,
} from '@atproto/lex'
import { AuthRequiredError, createServer } from '@atproto/xrpc-server'
import registerApps from '../src/api/app/bsky/unspecced/getAtmosphereApps.js'
import register from '../src/api/app/bsky/unspecced/getAtmosphereExploreTab.js'
import registerRecommendedActivity from '../src/api/app/bsky/unspecced/getAtmosphereRecommendedActivity.js'
import { ServerConfig } from '../src/config.js'
import type { AppContext } from '../src/context.js'
import { Gate } from '../src/feature-gates/gates.js'
import { FeatureGatesClient } from '../src/feature-gates/index.js'
import { Hydrator } from '../src/hydration/hydrator.js'
import { ImageUriBuilder } from '../src/image/uri.js'
import { app, type com, place, site, social } from '../src/lexicons/index.js'
import { httpLogger } from '../src/logger.js'
import { Service } from '../src/proto/bsky_connect.js'
import {
  GetAtmosphereBacklinksResponse,
  RecordLookupStatus,
} from '../src/proto/bsky_pb.js'
import { Views } from '../src/views/index.js'
import { VideoUriBuilder } from '../src/views/util.js'

const grainGallery = social.grain.gallery
const grainGalleryItem = social.grain.gallery.item
const grainPhoto = social.grain.photo
const streamLivestream = place.stream.livestream
const nativeFetch = globalThis.fetch
const author = 'did:plc:author'
const viewer = 'did:plc:viewer'
const labeler = 'did:plc:labeler'
const cid = 'bafyreie5sviu7eeu3vf6n3lrlmqef2vdlwmgzd6zpolov56agdxtshdpda'
const photoCid = 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'
const publishedAt = '2026-10-01T00:00:00.000Z'
const docUri = atUri(author, site.standard.document.$type, 'story')
const pubUri = atUri(author, site.standard.publication.$type, 'publication')
const galleryUri = atUri(author, grainGallery.$type, 'gallery')
const itemUri = atUri(author, grainGalleryItem.$type, 'item')
const photoUri = atUri(author, grainPhoto.$type, 'photo')
const liveUri = atUri(author, streamLivestream.$type, 'live')
const doc2Uri = atUri(author, site.standard.document.$type, 'story2')
const missingUri = atUri(author, site.standard.document.$type, 'missing')
const group = (canonicalUri: unknown) => ({ canonicalUri })
const service = 'https://cms.bsky.app/atmosphere-explore-tab'
// The dataplane rejects larger record lookups; the fixture does too.
const dataplaneRecordLimit = 100
const frozenNow = Date.parse(publishedAt)
const at = (offsetMs: number) => toDatetimeString(frozenNow + offsetMs)

// Lists are shuffled before hydration. Default to a Fisher-Yates no-op (every
// swap index equals the current index) so order assertions are deterministic;
// shuffle tests override the value. Restored after every test.
beforeEach(() => {
  vi.spyOn(Math, 'random').mockReturnValue(1 - Number.EPSILON)
})
afterEach(() => {
  vi.restoreAllMocks()
})
const lists = [
  {
    key: 'articles',
    baseUri: docUri,
    uriFor: (name: string) => atUri(author, site.standard.document.$type, name),
  },
  {
    key: 'publications',
    baseUri: pubUri,
    uriFor: (name: string) =>
      atUri(author, site.standard.publication.$type, name),
  },
  {
    key: 'photos',
    baseUri: galleryUri,
    uriFor: (name: string) => atUri(author, grainGallery.$type, name),
  },
  {
    key: 'livestreams',
    baseUri: liveUri,
    uriFor: (name: string) => atUri(author, streamLivestream.$type, name),
  },
] as const
type ListKey = (typeof lists)[number]['key']
// Only livestreams honor schedule fields.
const unscheduledLists = lists.filter(({ key }) => key !== 'livestreams')

// The explore tab only shows `featured: true` apps, so fixture apps default to
// featured. Override with `featured: false`/`undefined` to exercise the filter.
function workerBody(config: unknown) {
  const { apps, ...rest } = (config ?? {}) as { apps?: unknown }
  if (!Array.isArray(apps)) return config
  const isObject = (a: unknown): a is object =>
    typeof a === 'object' && a !== null && !Array.isArray(a)
  return {
    ...rest,
    apps: apps.map((a) => (isObject(a) ? { featured: true, ...a } : a)),
  }
}

async function setup(config: unknown = {}, exploreEnabled = true) {
  const records = new Map<AtUriString, TypedLexMap>([
    [
      docUri,
      site.standard.document.$build({
        title: 'Article',
        site: pubUri,
        path: '/story',
        publishedAt,
        textContent: 'one two three',
      }),
    ],
    [
      doc2Uri,
      site.standard.document.$build({
        title: 'Second article',
        site: pubUri,
        path: '/story2',
        publishedAt,
        textContent: 'four five six',
      }),
    ],
    [
      pubUri,
      site.standard.publication.$build({
        name: 'Publication',
        url: 'https://example.com/blog',
        basicTheme: site.standard.theme.basic.$build({
          background: site.standard.theme.color.rgb.$build({
            r: 255,
            g: 255,
            b: 255,
          }),
          foreground: site.standard.theme.color.rgb.$build({
            r: 0,
            g: 0,
            b: 0,
          }),
          accent: site.standard.theme.color.rgb.$build({
            r: 0,
            g: 100,
            b: 255,
          }),
          accentForeground: site.standard.theme.color.rgb.$build({
            r: 255,
            g: 255,
            b: 255,
          }),
        }),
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
    [
      photoUri,
      grainPhoto.$build({
        photo: {
          $type: 'blob',
          ref: parseCid(photoCid),
          mimeType: 'image/jpeg',
          size: 12,
        },
        alt: 'A photo',
      }),
    ],
    [
      liveUri,
      streamLivestream.$build({
        title: 'Live',
        url: 'https://stream.place/replication',
        canonicalUrl: 'https://stream.place/author',
        createdAt: publishedAt,
        lastSeenAt: currentDatetimeString(),
        thumb: {
          $type: 'blob',
          ref: parseCid(photoCid),
          mimeType: 'image/jpeg',
          size: 12,
        },
      }),
    ],
  ])
  // Gallery item backlinks by gallery.
  const galleryItems = new Map<AtUriString, AtUriString[]>([
    [galleryUri, [itemUri]],
  ])
  const viewerActions = new Map<AtUriString, AtUriString>()
  const takenDown = new Set<string>()
  const takenDownActors = new Set<string>()
  // Per-DID actor overrides; unlisted DIDs are existing, profile-less actors.
  const actors = new Map<
    string,
    { exists?: boolean; handle?: string; profile?: TypedLexMap }
  >()
  const blockedActors = new Set<string>()
  const knownFollowers = new Map<string, string[]>()
  const labels: com.atproto.label.defs.Label[] = []
  const lookup = (uri: string) => {
    const record = records.get(uri as AtUriString)
    return {
      ref: { uri, cid },
      status: takenDown.has(uri)
        ? RecordLookupStatus.TAKEN_DOWN
        : record
          ? RecordLookupStatus.FOUND
          : RecordLookupStatus.NOT_FOUND,
      record: record
        ? { cid, record: Buffer.from(lexStringify(record)) }
        : undefined,
    }
  }
  const dataplane = createPromiseClient(
    Service,
    createRouterTransport(({ service }) => {
      service(Service, {
        getRecordsByURI: ({ uris }) => {
          if (uris.length > dataplaneRecordLimit) {
            throw new ConnectError(
              `at most ${dataplaneRecordLimit} URIs are allowed`,
              Code.InvalidArgument,
            )
          }
          return { results: uris.map(lookup) }
        },
        getAtmosphereBacklinkCounts: ({ targetUris }) => ({
          results: targetUris.map((targetUri) => ({
            targetUri,
            counts: {
              [site.standard.graph.recommend.$type]: 7n,
              [site.standard.graph.subscription.$type]: 4n,
            },
          })),
        }),
        getAtmosphereBacklinks: ({ collection, targetUri }) => ({
          backlinks:
            collection === grainGalleryItem.$type
              ? (galleryItems.get(targetUri as AtUriString) ?? []).map(
                  (uri) => ({ uri }),
                )
              : [],
        }),
        getAtmosphereBacklinksByActor: ({
          targetUris,
          actorDid,
          collection,
        }) => ({
          results: targetUris.map((targetUri) => {
            const action =
              actorDid === viewer
                ? viewerActions.get(targetUri as AtUriString)
                : undefined
            return {
              targetUri,
              uris: action?.includes(`/${collection}/`) ? [action] : [],
            }
          }),
        }),
        getActors: ({ dids }) => ({
          actors: dids.map((did) => {
            const actor = actors.get(did)
            return {
              exists: actor?.exists ?? true,
              handle: actor?.handle ?? 'author.test',
              takenDown: takenDownActors.has(did),
              profile: actor?.profile
                ? { cid, record: Buffer.from(lexStringify(actor.profile)) }
                : undefined,
            }
          }),
        }),
        sampleFollowsFollowing: ({ targetDids }) => ({
          results: targetDids.map((did) => ({
            dids: knownFollowers.get(did) ?? [],
            totalKnown: knownFollowers.get(did)?.length ?? 0,
          })),
        }),
        getBlockExistence: ({ pairs }) => ({ blocks: pairs.map(() => ({})) }),
        getCountsForUsers: ({ dids }) => ({
          followers: dids.map(() => 3),
          following: dids.map(() => 2),
          posts: dids.map(() => 1),
          lists: dids.map(() => 0),
          feeds: dids.map(() => 0),
          starterPacks: dids.map(() => 0),
        }),
        getRelationships: ({ targetDids }) => ({
          relationships: targetDids.map((did) => ({
            following: atUri(viewer, app.bsky.graph.follow.$type, 'follow'),
            blockedBy: blockedActors.has(did)
              ? atUri(did as typeof author, app.bsky.graph.block.$type, 'block')
              : '',
          })),
        }),
        getLabels: () => ({
          labels: labels.map((label) => Buffer.from(lexStringify(label))),
        }),
        getPostRecords: ({ uris }) => ({
          records: uris.map((uri) => {
            const record = records.get(uri as AtUriString)
            return {
              cid,
              takedownRef: takenDown.has(uri) ? 'takedown' : undefined,
              record: record ? Buffer.from(lexStringify(record)) : undefined,
            }
          }),
          meta: uris.map(() => ({})),
        }),
        getRecordsByRef: ({ refs }) => ({
          results: refs.map(({ uri }) => lookup(uri)),
        }),
        getInteractionCounts: ({ refs }) => ({
          likes: refs.map(() => 12),
          replies: refs.map(() => 3),
        }),
        getLikesByActorAndSubjects: ({ refs }) => ({
          uris: refs.map(() => atUri(viewer, app.bsky.feed.like.$type, 'like')),
        }),
        getRepostsByActorAndSubjects: () => ({}),
        getBookmarksByActorAndSubjects: () => ({}),
        getThreadMutesOnSubjects: () => ({}),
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
  })
  const cfg = { atmosphereExploreTabService: service as string | undefined }
  // Independent Iris upstream with its own client and fetch; never derived from
  // worker content.
  const iris = {
    response: { articles: [], recIdStr: '123' } as unknown,
    galleryResponse: { galleries: [], recIdStr: 'gallery-123' } as unknown,
    activityResponse: { items: [], recIdStr: 'activity-123' } as unknown,
    respond: undefined as
      undefined | ((request: Request) => Response | Promise<Response>),
    fetchMock: vi.fn<typeof globalThis.fetch>(),
  }
  iris.fetchMock.mockImplementation(async (input, init) => {
    const request = new Request(input, init)
    if (iris.respond) return iris.respond(request)
    const pathname = new URL(request.url).pathname
    return Response.json(
      pathname ===
        `/xrpc/${app.bsky.unspecced.getAtmosphereActivityRecommendations.$lxm}`
        ? iris.activityResponse
        : pathname ===
            `/xrpc/${app.bsky.unspecced.getAtmosphereExploreGalleryRecommendations.$lxm}`
          ? iris.galleryResponse
          : iris.response,
    )
  })
  const ctx = {
    cfg,
    hydrator,
    views,
    featureGatesClient,
    irisClient: new Client(
      {
        service: 'https://iris.test',
        headers: { authorization: 'Bearer iris-key' },
        fetch: iris.fetchMock,
      },
      { strictResponseProcessing: false, validateResponse: false },
    ) as Client | undefined,
    reqLabelers: () => ({ dids: [labeler], redact: new Set([labeler]) }),
    authVerifier: {
      standardReadOptional:
        () =>
        async ({ req }) => {
          if (
            req.headers.authorization &&
            req.headers.authorization !== 'Bearer valid'
          )
            throw new AuthRequiredError()
          return req.headers.authorization
            ? {
                credentials: {
                  type: 'standard',
                  iss: viewer,
                  aud: 'did:plc:appview',
                },
              }
            : { credentials: { type: 'none', iss: null } }
        },
    } satisfies Pick<AppContext['authVerifier'], 'standardReadOptional'>,
  } as unknown as AppContext
  const xrpc = createServer([], { validateResponse: true })
  const fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json(workerBody(config)))
  register(xrpc, ctx)
  registerApps(xrpc, ctx)
  registerRecommendedActivity(xrpc, ctx)
  const enabledGates = new Set(
    exploreEnabled ? [Gate.AtmosphereScreenEndpointsEnable] : [],
  )
  const gateScope = vi
    .spyOn(featureGatesClient, 'scope')
    .mockImplementation(() => ({
      Gate,
      checkGate: (gate) => enabledGates.has(gate),
      checkGates: (gates) =>
        new Map(gates.map((gate) => [gate, enabledGates.has(gate)])),
    }))
  const server = createHttpServer(xrpc.router)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string')
    throw new Error('Missing listen address')
  return {
    records,
    galleryItems,
    viewerActions,
    takenDown,
    takenDownActors,
    actors,
    blockedActors,
    knownFollowers,
    labels,
    dataplane,
    hydrator,
    cfg,
    ctx: ctx as unknown as { irisClient: Client | undefined },
    fetchMock,
    iris,
    featureGatesClient,
    gateScope,
    /** Turns the Iris article gate on (or off) for this fixture's requests. */
    setIrisGate(enabled = true) {
      if (enabled) enabledGates.add(Gate.AtmosphereExploreArticlesIrisEnable)
      else enabledGates.delete(Gate.AtmosphereExploreArticlesIrisEnable)
      return gateScope
    },
    setGalleryIrisGate(enabled = true) {
      if (enabled) enabledGates.add(Gate.AtmosphereExploreGalleriesIrisEnable)
      else enabledGates.delete(Gate.AtmosphereExploreGalleriesIrisEnable)
    },
    query: async (
      authenticated = false,
      params: app.bsky.unspecced.getAtmosphereExploreTab.$Params = {},
      headers: Partial<Record<string, string>> = {},
    ) => {
      const url = new URL(
        `http://127.0.0.1:${address.port}/xrpc/${app.bsky.unspecced.getAtmosphereExploreTab.$lxm}`,
      )
      for (const [key, value] of Object.entries(params)) {
        if (Array.isArray(value)) {
          for (const item of value) url.searchParams.append(key, item)
        } else if (value !== undefined) {
          url.searchParams.set(key, value)
        }
      }
      const response = await nativeFetch(url, {
        headers: {
          ...(authenticated ? { authorization: 'Bearer valid' } : {}),
          ...(Object.fromEntries(
            Object.entries(headers).filter(([, value]) => value !== undefined),
          ) as Record<string, string>),
        },
      })
      const body = await response.json()
      return {
        status: response.status,
        body: body as app.bsky.unspecced.getAtmosphereExploreTab.$OutputBody,
      }
    },
    queryRecommendedActivity: async (
      authenticated = false,
      params: Partial<app.bsky.unspecced.getAtmosphereRecommendedActivity.$Params> = {},
      headers: Record<string, string> = {},
    ) => {
      const url = new URL(
        `http://127.0.0.1:${address.port}/xrpc/${app.bsky.unspecced.getAtmosphereRecommendedActivity.$lxm}`,
      )
      if (params.limit !== undefined)
        url.searchParams.set('limit', String(params.limit))
      if (params.kind !== undefined) url.searchParams.set('kind', params.kind)
      for (const lang of params.langs ?? [])
        url.searchParams.append('langs', lang)
      const response = await nativeFetch(url, {
        headers: {
          ...(authenticated ? { authorization: 'Bearer valid' } : {}),
          ...headers,
        },
      })
      return {
        status: response.status,
        headers: response.headers,
        body: (await response.json()) as app.bsky.unspecced.getAtmosphereRecommendedActivity.$OutputBody,
      }
    },
    queryApps: async (
      authenticated = false,
      params: app.bsky.unspecced.getAtmosphereApps.$Params = {},
    ) => {
      const url = new URL(
        `http://127.0.0.1:${address.port}/xrpc/${app.bsky.unspecced.getAtmosphereApps.$lxm}`,
      )
      if (params.category !== undefined)
        url.searchParams.set('category', params.category)
      const response = await nativeFetch(url, {
        headers: authenticated ? { authorization: 'Bearer valid' } : {},
      })
      return {
        status: response.status,
        body: (await response.json()) as app.bsky.unspecced.getAtmosphereApps.$OutputBody,
      }
    },
    async [Symbol.asyncDispose]() {
      gateScope.mockRestore()
      fetchMock.mockRestore()
      await server[Symbol.asyncDispose]()
    },
  }
}

const curatedBanner = {
  id: 'banner',
  title: 'Explore',
  image: 'https://example.com/banner.jpg',
}
const curated = {
  announcementBanners: [{ ...curatedBanner, status: 'enabled' }],
  articles: [group(missingUri), group(docUri), group(docUri)],
  publications: [group(pubUri)],
  photos: [group(galleryUri)],
  livestreams: [group(liveUri)],
  apps: [{ id: 'app', title: 'An app', url: 'https://example.com/app' }],
}

describe('Atmosphere Explore access gate', () => {
  test.each([false, true])(
    'returns 403 when disabled (authenticated: %s)',
    async (authenticated) => {
      await using fixture = await setup(curated, false)
      fixture.setIrisGate()
      using hydrate = vi.spyOn(fixture.hydrator, 'createContext')
      expect(await fixture.query(authenticated)).toEqual({
        status: 403,
        body: {
          error: 'Forbidden',
          message: 'Atmosphere Explore is not enabled',
        },
      })
      expect(hydrate).not.toHaveBeenCalled()
      expect(fixture.fetchMock).not.toHaveBeenCalled()
      expect(fixture.iris.fetchMock).not.toHaveBeenCalled()
    },
  )

  it('returns 403 when feature gates are unconfigured, even without a worker', async () => {
    await using fixture = await setup()
    fixture.gateScope.mockRestore()
    fixture.cfg.atmosphereExploreTabService = undefined
    expect((await fixture.query()).status).toBe(403)
    expect(fixture.fetchMock).not.toHaveBeenCalled()
    expect(fixture.iris.fetchMock).not.toHaveBeenCalled()
  })

  test.each([false, true])(
    'allows access when enabled (authenticated: %s)',
    async (authenticated) => {
      await using fixture = await setup(curated)
      expect((await fixture.query(authenticated)).status).toBe(200)
      expect(fixture.fetchMock).toHaveBeenCalledOnce()
    },
  )
})

describe('Atmosphere Explore', () => {
  it('populates subscriptions on publications and article publishers only for authenticated viewers', async () => {
    await using fixture = await setup(curated)
    const subscription = atUri(
      viewer,
      site.standard.graph.subscription.$type,
      'sub',
    )
    fixture.viewerActions.set(pubUri, subscription)
    using byActor = vi.spyOn(fixture.dataplane, 'getAtmosphereBacklinksByActor')
    const publicationViewers = (
      body: app.bsky.unspecced.getAtmosphereExploreTab.$OutputBody,
    ) => [
      ...body.publications.items.map(({ view }) => view.viewer),
      ...body.articles.items.map(({ view }) => view.publisher?.viewer),
    ]

    const anonymous = await fixture.query()
    expect(anonymous.status).toBe(200)
    expect(publicationViewers(anonymous.body)).toEqual([
      undefined,
      undefined,
      undefined,
    ])
    expect(byActor).not.toHaveBeenCalled()
    const subscribed = await fixture.query(true)
    expect(subscribed.status).toBe(200)
    expect(publicationViewers(subscribed.body)).toEqual([
      { subscription },
      { subscription },
      { subscription },
    ])
    expect(
      byActor.mock.calls.filter(
        ([req]) => req.collection === site.standard.graph.subscription.$type,
      ),
    ).toHaveLength(1)
    fixture.viewerActions.clear()
    const unsubscribed = await fixture.query(true)
    expect(unsubscribed.status).toBe(200)
    expect(publicationViewers(unsubscribed.body)).toEqual([{}, {}, {}])
  })

  test.each([false, true])(
    'hydrates article and livestream posts over HTTP (authenticated: %s)',
    async (authenticated) => {
      await using fixture = await setup(curated)
      using exactRecords = vi.spyOn(fixture.dataplane, 'getRecordsByRef')
      const postAuthor = 'did:plc:announcer'
      const postUri = atUri(
        postAuthor,
        app.bsky.feed.post.$type,
        'announcement',
      )
      fixture.records.set(
        postUri,
        app.bsky.feed.post.$build({
          text: 'Read and watch',
          createdAt: publishedAt,
          embed: app.bsky.embed.external.$build({
            external: {
              uri: 'https://example.com/blog/story',
              title: 'Author-supplied title',
              description: '',
              associatedRefs: [{ uri: docUri, cid }],
            },
          }),
        }),
      )
      // @NOTE The declared reference can pin an older version of the post.
      const postRef = {
        uri: postUri,
        cid: 'bafyreidp33zeeo7kwlj6qw5wyvbkdcs4fl4uj4dhgifpzgno3nfbl4amoq',
      }
      fixture.records.get(docUri)!.bskyPostRef = postRef
      fixture.records.get(liveUri)!.post = postRef

      const { status, body } = await fixture.query(authenticated)
      expect(status).toBe(200)
      expect(exactRecords).not.toHaveBeenCalled()
      for (const item of [body.articles.items[0], body.livestreams.items[0]]) {
        expect(item.viewBskyPost).toMatchObject({
          uri: postUri,
          cid,
          author: { did: postAuthor },
          record: { text: 'Read and watch' },
          likeCount: 12,
          replyCount: 3,
          embed: {
            external: { title: 'Article' },
          },
        })
        expect(item.viewBskyPost?.viewer?.like).toBe(
          authenticated
            ? atUri(viewer, app.bsky.feed.like.$type, 'like')
            : undefined,
        )
        expect(item.bskyPostRef).toEqual(postRef)
      }
    },
  )

  test.each([
    'missing',
    'takedown',
    'unavailable',
    'blocked',
    'no-unauthenticated',
  ])('keeps external views when their associated post is %s', async (kind) => {
    await using fixture = await setup(curated)
    const postAuthor = 'did:plc:announcer'
    const postUri = atUri(postAuthor, app.bsky.feed.post.$type, 'announcement')
    fixture.records.set(
      postUri,
      app.bsky.feed.post.$build({
        text: 'Read and watch',
        createdAt: publishedAt,
      }),
    )
    fixture.records.get(docUri)!.bskyPostRef = { uri: postUri, cid }
    fixture.records.get(liveUri)!.post = { uri: postUri, cid }
    if (kind === 'missing') fixture.records.delete(postUri)
    if (kind === 'takedown') fixture.takenDown.add(postUri)
    if (kind === 'unavailable')
      fixture.actors.set(postAuthor, { exists: false })
    if (kind === 'blocked') fixture.blockedActors.add(postAuthor)
    if (kind === 'no-unauthenticated') {
      fixture.labels.push({
        src: labeler,
        uri: postAuthor,
        val: '!no-unauthenticated',
        cts: publishedAt,
      })
    }

    const { status, body } = await fixture.query(kind === 'blocked')
    expect(status).toBe(200)
    expect(body.articles.items[0].view.title).toBe('Article')
    expect(body.livestreams.items[0].view.title).toBe('Live')
    expect(body.articles.items[0].bskyPostRef).toEqual({ uri: postUri, cid })
    expect(body.livestreams.items[0].bskyPostRef).toEqual({ uri: postUri, cid })
    expect(body.articles.items[0]).not.toHaveProperty('viewBskyPost')
    expect(body.livestreams.items[0]).not.toHaveProperty('viewBskyPost')
  })

  test.each(['getPostRecords', 'getInteractionCounts'] as const)(
    'preserves Explore content and references when %s fails',
    async (method) => {
      await using fixture = await setup(curated)
      const postUri = atUri(author, app.bsky.feed.post.$type, 'announcement')
      const postRef = { uri: postUri, cid }
      fixture.records.set(
        postUri,
        app.bsky.feed.post.$build({
          text: 'Read and watch',
          createdAt: publishedAt,
        }),
      )
      fixture.records.get(docUri)!.bskyPostRef = postRef
      fixture.records.get(liveUri)!.post = postRef
      using _failure = vi
        .spyOn(fixture.dataplane, method)
        .mockRejectedValue(
          new ConnectError('post lookup failed', Code.Unavailable),
        )

      const { status, body } = await fixture.query(true)

      expect(status).toBe(200)
      expect(body).toMatchObject({
        publications: {
          items: [
            {
              view: {
                $type: app.bsky.embed.external.viewArticlePublication.$type,
              },
            },
          ],
        },
        photos: {
          items: [
            { view: { $type: app.bsky.embed.external.viewGallery.$type } },
          ],
        },
        apps: curated.apps,
        announcementBanner: curatedBanner,
      })
      expect(body.articles.items[0].view.title).toBe('Article')
      expect(body.livestreams.items[0].view.title).toBe('Live')
      for (const item of [...body.articles.items, ...body.livestreams.items]) {
        expect(item.bskyPostRef).toEqual(postRef)
        expect(item).not.toHaveProperty('viewBskyPost')
      }
    },
  )

  it('hydrates canonical views, associations, and ordering', async () => {
    await using fixture = await setup(curated)
    const { status, body } = await fixture.query()
    expect(status).toBe(200)
    expect(body.announcementBanner).toEqual(curatedBanner)
    expect(body.apps).toEqual(curated.apps)
    const article = body.articles.items[0].view
    expect(app.bsky.embed.external.viewArticle.$matches(article)).toBe(true)
    expect(article).toMatchObject({
      title: 'Article',
      uri: 'https://example.com/blog/story',
      likeCount: 7,
      readingTime: 1,
    })
    expect(
      body.articles.items[1].view.associatedRefs?.map(({ uri }) => uri),
    ).toEqual([docUri, pubUri])
    expect(article.publisher).toMatchObject({
      title: 'Publication',
      subscriptionCount: 4,
      theme: { background: '#ffffff', accent: '#0064ff' },
    })
    expect(
      app.bsky.embed.external.viewArticlePublication.$matches(
        body.publications.items[0].view,
      ),
    ).toBe(true)
    const gallery = body.photos.items[0].view
    expect(app.bsky.embed.external.viewGallery.$matches(gallery)).toBe(true)
    expect(gallery.uri).toBe(
      `https://grain.social/profile/${author}/gallery/gallery`,
    )
    expect(gallery.associatedRefs?.map(({ uri }) => uri)).toEqual([
      galleryUri,
      itemUri,
      photoUri,
    ])
    expect(gallery.items[0]).toMatchObject({
      $type: app.bsky.embed.external.viewGalleryImage.$type,
      thumbnail: `https://images.example.com/feed_thumbnail/plain/${author}/${photoCid}`,
      alt: 'A photo',
    })
    expect(body.livestreams.items[0].view).toMatchObject({
      $type: app.bsky.embed.external.viewLivestream.$type,
      uri: 'https://stream.place/author',
      image: `https://images.example.com/feed_thumbnail/plain/${author}/${photoCid}`,
      active: true,
      startedAt: publishedAt,
    })
    const request = fixture.fetchMock.mock.calls[0][0] as Request
    expect(request.url).toBe(service)
    expect(request.headers.get('authorization')).toBeNull()
    expect(request.redirect).toBe('error')
  })

  it('uses only canonicalUri as the root for every section, ignoring uris', async () => {
    await using fixture = await setup({
      articles: [{ canonicalUri: docUri, uris: [missingUri, pubUri] }],
      publications: [{ canonicalUri: pubUri, uris: ['bad'] }],
      photos: [{ canonicalUri: galleryUri, uris: [photoUri, null] }],
      livestreams: [{ canonicalUri: liveUri, uris: [missingUri] }],
    })
    using hydrate = vi.spyOn(
      fixture.hydrator,
      'hydrateEmbedExternalViewFromUris',
    )
    using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
    const { status, body } = await fixture.query()

    expect(status).toBe(200)
    expect(hydrate).toHaveBeenCalledWith(
      [docUri, pubUri, galleryUri, liveUri],
      expect.objectContaining({ viewer: null }),
      { knownInteractors: true },
    )
    expect(
      hydrate.mock.calls.filter(([, , options]) => !options?.seenRecordKeys),
    ).toHaveLength(1)
    expect(lookup.mock.calls[0][0].uris).toEqual([
      docUri,
      pubUri,
      galleryUri,
      liveUri,
    ])
    expect(lookup.mock.calls.flatMap(([params]) => params.uris)).not.toContain(
      missingUri,
    )
    expect(body.articles.items).toHaveLength(1)
    expect(body.publications.items).toHaveLength(1)
    expect(body.photos.items).toHaveLength(1)
    expect(
      body.photos.items[0].view.associatedRefs?.map(({ uri }) => uri),
    ).toEqual([galleryUri, itemUri, photoUri])
    expect(body.livestreams.items).toHaveLength(1)
  })

  it('renders canonical-only entries and discovers their dependencies', async () => {
    await using fixture = await setup({
      articles: [{ canonicalUri: docUri }],
      photos: [{ canonicalUri: galleryUri }],
    })
    using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
    const { status, body } = await fixture.query()

    expect(status).toBe(200)
    expect(lookup.mock.calls[0][0].uris).toEqual([docUri, galleryUri])
    const looked = lookup.mock.calls.flatMap(([params]) => params.uris)
    expect(looked).toEqual(expect.arrayContaining([pubUri, photoUri]))
    expect(body.articles.items[0].view.publisher).toMatchObject({
      title: 'Publication',
    })
    expect(
      body.photos.items[0].view.associatedRefs?.map(({ uri }) => uri),
    ).toEqual([galleryUri, itemUri, photoUri])
  })

  it('renders a selected gallery whose photos all omit alt', async () => {
    const noAltGalleryUri = atUri(author, grainGallery.$type, 'no-alt')
    await using fixture = await setup({
      photos: [group(galleryUri), group(noAltGalleryUri)],
    })
    fixture.records.set(
      noAltGalleryUri,
      grainGallery.$build({ title: 'No alt', createdAt: publishedAt }),
    )
    const noAltItems = Array.from({ length: 2 }, (_, i) => {
      const rkey = `no-alt-${i}`
      const item = atUri(author, grainGalleryItem.$type, rkey)
      const photo = atUri(author, grainPhoto.$type, rkey)
      fixture.records.set(
        item,
        grainGalleryItem.$build({
          gallery: noAltGalleryUri,
          item: photo,
          position: i,
          createdAt: publishedAt,
        }),
      )
      fixture.records.set(
        photo,
        grainPhoto.$build({
          photo: {
            $type: 'blob',
            ref: parseCid(photoCid),
            mimeType: 'image/jpeg',
            size: 12,
          },
          aspectRatio: { width: 4, height: 3 },
        }),
      )
      return { item, photo }
    })
    fixture.galleryItems.set(
      noAltGalleryUri,
      noAltItems.map(({ item }) => item),
    )
    const { status, body } = await fixture.query()

    expect(status).toBe(200)
    expect(body.photos.items.map(({ view }) => view.uri)).toEqual([
      `https://grain.social/profile/${author}/gallery/gallery`,
      `https://grain.social/profile/${author}/gallery/no-alt`,
    ])
    const gallery = body.photos.items[1].view
    assert(app.bsky.embed.external.viewGallery.$matches(gallery))
    expect(gallery.associatedRefs?.map(({ uri }) => uri)).toEqual([
      noAltGalleryUri,
      ...noAltItems.flatMap(({ item, photo }) => [item, photo]),
    ])
    expect(gallery.items).toHaveLength(2)
    for (const image of gallery.items) {
      expect(image).toMatchObject({
        $type: app.bsky.embed.external.viewGalleryImage.$type,
        thumbnail: `https://images.example.com/feed_thumbnail/plain/${author}/${photoCid}`,
        aspectRatio: { width: 4, height: 3 },
      })
      expect(image).not.toHaveProperty('alt')
    }
  })

  it('renders dependency passes larger than one record request', async () => {
    const galleries = Array.from({ length: 10 }, (_, i) =>
      atUri(author, grainGallery.$type, `large${i}`),
    )
    // The publication is not a root, so the first dependency pass is the
    // publication plus 100 items, and the next is 100 photos.
    await using fixture = await setup({
      articles: [group(docUri)],
      photos: galleries.map(group),
    })
    const alts = galleries.map((gallery, g) => {
      fixture.records.set(
        gallery,
        grainGallery.$build({ title: `Gallery ${g}`, createdAt: publishedAt }),
      )
      const items = Array.from({ length: 10 }, (_, i) => {
        const rkey = `large${g}-${i}`
        const item = atUri(author, grainGalleryItem.$type, rkey)
        const photo = atUri(author, grainPhoto.$type, rkey)
        fixture.records.set(
          item,
          grainGalleryItem.$build({
            gallery,
            item: photo,
            position: i,
            createdAt: publishedAt,
          }),
        )
        fixture.records.set(
          photo,
          grainPhoto.$build({
            photo: {
              $type: 'blob',
              ref: parseCid(photoCid),
              mimeType: 'image/jpeg',
              size: 12,
            },
            alt: `Photo ${rkey}`,
          }),
        )
        return item
      })
      fixture.galleryItems.set(gallery, items)
      return items.map((_, i) => `Photo large${g}-${i}`)
    })
    using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
    const { status, body } = await fixture.query()

    expect(status).toBe(200)
    const requests = lookup.mock.calls.map(([params]) => params.uris ?? [])
    expect(requests.map((uris) => uris.length)).toEqual([11, 100, 1, 100])
    expect(new Set(requests.flat()).size).toBe(212)
    expect(body.articles.items).toHaveLength(1)
    expect(body.articles.items[0].view.publisher).toMatchObject({
      title: 'Publication',
    })
    expect(body.photos.items.map(({ view }) => view.uri)).toEqual(
      galleries.map(
        (_, i) => `https://grain.social/profile/${author}/gallery/large${i}`,
      ),
    )
    expect(
      body.photos.items.map(({ view }) =>
        view.items.map(
          (item) =>
            app.bsky.embed.external.viewGalleryImage.$ifMatches(item)?.alt,
        ),
      ),
    ).toEqual(alts)
  })

  describe('invalid canonical roots', () => {
    const badRoots = (baseUri: AtUriString) => {
      const col = baseUri.split('/')[3]
      return [
        { note: 'missing', worker: {} },
        { note: 'null', worker: { canonicalUri: null } },
        { note: 'number', worker: { canonicalUri: 42 } },
        { note: 'array', worker: { canonicalUri: [baseUri] } },
        { note: 'empty', worker: { canonicalUri: '' } },
        { note: 'malformed', worker: { canonicalUri: 'bad' } },
        { note: 'authority only', worker: { canonicalUri: `at://${author}` } },
        {
          note: 'missing rkey',
          worker: { canonicalUri: `at://${author}/${col}` },
        },
        {
          note: 'handle authority',
          worker: { canonicalUri: `at://author.test/${col}/x` },
        },
      ]
    }

    test.each(lists)(
      'does not fall back to uris for $key when canonicalUri is unusable',
      async ({ key, baseUri }) => {
        for (const { worker } of badRoots(baseUri)) {
          await using fixture = await setup({
            [key]: [{ ...worker, uris: [baseUri, baseUri] }],
          })
          using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
          const { status, body } = await fixture.query()

          expect(status).toBe(200)
          expect(body[key].items).toEqual([])
          expect(lookup.mock.calls.flatMap(([params]) => params.uris)).toEqual(
            [],
          )
        }
      },
    )

    const wrongModality = {
      articles: pubUri,
      publications: liveUri,
      photos: photoUri,
      livestreams: pubUri,
    } as const

    test.each(lists)(
      'does not substitute uris for an unavailable or wrong-type $key root',
      async ({ key, baseUri, uriFor }) => {
        for (const canonicalUri of [uriFor('missing'), wrongModality[key]]) {
          await using fixture = await setup({
            [key]: [{ canonicalUri, uris: [baseUri] }],
          })
          using hydrate = vi.spyOn(
            fixture.hydrator,
            'hydrateEmbedExternalViewFromUris',
          )
          using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
          const { status, body } = await fixture.query()

          expect(status).toBe(200)
          expect(body[key].items).toEqual([])
          expect(hydrate.mock.calls[0][0]).toEqual([canonicalUri])
          expect(
            lookup.mock.calls.flatMap(([params]) => params.uris),
          ).not.toContain(baseUri)
        }
      },
    )

    test.each(lists)(
      'lets invalid $key roots consume selection slots without refilling',
      async ({ key, uriFor }) => {
        const roots = Array.from({ length: 8 }, (_, i) => uriFor(`root-${i}`))
        await using fixture = await setup({
          [key]: [
            { uris: [roots[0]] },
            { canonicalUri: null, uris: [roots[0]] },
            { canonicalUri: 'bad', uris: [roots[0]] },
            ...roots.slice(0, 7).map((canonicalUri) => ({ canonicalUri })),
            { canonicalUri: roots[7] },
          ],
        })
        using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
        const { status } = await fixture.query()

        expect(status).toBe(200)
        expect(lookup.mock.calls[0][0].uris).toEqual(roots.slice(0, 7))
        expect(
          lookup.mock.calls.flatMap(([params]) => params.uris),
        ).not.toContain(roots[7])
      },
    )
  })

  describe('ignored uris metadata', () => {
    test.each([
      { note: 'string', uris: 'not-an-array' },
      { note: 'null', uris: null },
      { note: 'number', uris: 42 },
      { note: 'object', uris: { a: 1 } },
      { note: 'empty', uris: [] },
      { note: 'non-URIs', uris: [1, null, 'bad'] },
      { note: 'oversized', uris: Array.from({ length: 5000 }, () => docUri) },
    ])('does not validate or count a $note uris value', async ({ uris }) => {
      for (const { key, baseUri } of lists) {
        await using fixture = await setup({
          [key]: [{ canonicalUri: baseUri, uris }],
        })
        const { status, body } = await fixture.query()

        expect(status).toBe(200)
        expect(body[key].items).toHaveLength(1)
      }
    })

    it('still counts ignored uris metadata toward the decoded body cap', async () => {
      await using fixture = await setup({
        articles: [
          {
            canonicalUri: docUri,
            uris: Array.from({ length: 12_000 }, () => docUri),
          },
        ],
      })
      using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
      expect((await fixture.query()).status).toBe(502)
      expect(lookup).not.toHaveBeenCalled()
    })
  })

  test.each([
    {},
    { 'x-atproto-bsky-geo-country': 'US' },
    { 'x-atproto-bsky-geo-region': 'WI' },
    { 'x-atproto-bsky-geo-country': 'US', 'x-atproto-bsky-geo-region': 'WI' },
    {
      'x-atproto-bsky-geo-country': 'US&extra=value',
      'x-atproto-bsky-geo-region': 'WI +/?#',
    },
  ])(
    'always fetches the full config regardless of request headers: %j',
    async (headers) => {
      await using fixture = await setup()
      expect(
        (
          await fixture.query(
            true,
            { langs: ['en', 'es'] },
            {
              ...headers,
              'x-atproto-bsky-topics': 'news',
              'x-bsky-topics': 'news',
            },
          )
        ).status,
      ).toBe(200)
      const request = fixture.fetchMock.mock.calls[0][0] as Request
      expect(request.url).toBe(service)
      expect(request.headers.get('authorization')).toBeNull()
      expect(request.headers.get('x-atproto-bsky-topics')).toBeNull()
      expect(request.headers.get('x-bsky-topics')).toBeNull()
      expect(request.headers.get('x-atproto-bsky-geo-country')).toBeNull()
      expect(request.headers.get('x-atproto-bsky-geo-region')).toBeNull()
    },
  )

  it('fetches the configured service URL as-is', async () => {
    await using fixture = await setup()
    fixture.cfg.atmosphereExploreTabService = `${service}?config=curated`
    expect(
      (
        await fixture.query(
          false,
          {},
          {
            'x-atproto-bsky-geo-country': 'US',
            'x-atproto-bsky-geo-region': 'WI',
          },
        )
      ).status,
    ).toBe(200)
    const request = fixture.fetchMock.mock.calls[0][0] as Request
    expect(request.url).toBe(`${service}?config=curated`)
  })

  test.each([
    { headers: {}, expectedBanner: 'global', expectedRoots: [] },
    {
      headers: {
        'x-atproto-bsky-geo-country': 'US',
        'x-atproto-bsky-geo-region': 'WI',
      },
      expectedBanner: 'us',
      expectedRoots: [doc2Uri],
    },
  ])(
    'ignores geo query params with headers $headers',
    async ({ headers, expectedBanner, expectedRoots }) => {
      await using fixture = await setup({
        announcementBanners: [
          { id: 'jp', status: 'enabled', locations: ['JP-13'] },
          { id: 'us', status: 'enabled', locations: ['US-WI'] },
          { id: 'global', status: 'enabled' },
        ],
        articles: [
          { canonicalUri: docUri, locations: ['JP-13'] },
          { canonicalUri: doc2Uri, locations: ['US-WI'] },
        ],
      })
      using hydrate = vi.spyOn(
        fixture.hydrator,
        'hydrateEmbedExternalViewFromUris',
      )
      const params = { langs: ['en'], countryCode: 'JP', regionCode: '13' }
      const { status, body } = await fixture.query(false, params, headers)
      expect(status).toBe(200)
      expect(body.announcementBanner?.id).toBe(expectedBanner)
      expect(hydrate.mock.calls[0][0]).toEqual(expectedRoots)
    },
  )

  describe('announcement banner', () => {
    const now = Date.parse(publishedAt)
    const at = (offsetMs: number) => new Date(now + offsetMs).toISOString()
    const day = 24 * 60 * 60 * 1000
    const banner = (id: string, extra: object = {}) => ({
      id,
      status: 'enabled',
      ...extra,
    })
    const us = {
      'x-atproto-bsky-geo-country': 'US',
      'x-atproto-bsky-geo-region': 'WI',
    }

    async function pickBanner(
      banners: unknown,
      headers: Partial<Record<string, string>> = {},
    ) {
      using _now = vi.spyOn(Date, 'now').mockReturnValue(now)
      await using fixture = await setup({ announcementBanners: banners })
      const { status, body } = await fixture.query(false, {}, headers)
      expect(status).toBe(200)
      return body.announcementBanner?.id
    }

    test.each([undefined, [], [banner('off', { status: 'disabled' })]])(
      'omits the banner when none is eligible: %j',
      async (banners) => {
        expect(await pickBanner(banners)).toBeUndefined()
      },
    )

    it('returns only presentation fields', async () => {
      using _now = vi.spyOn(Date, 'now').mockReturnValue(now)
      const presentation = {
        id: 'full',
        title: 'Title',
        description: 'Description',
        url: 'https://example.com/url',
        image: 'https://example.com/image.jpg',
        overlayColor: '#000000',
        textColor: '#ffffff',
      }
      await using fixture = await setup({
        announcementBanners: [
          {
            ...presentation,
            status: 'enabled',
            startsAt: at(-day),
            endsAt: at(day),
            locations: [],
            tags: ['news'],
            extra: 'value',
          },
        ],
      })
      const { status, body } = await fixture.query()
      expect(status).toBe(200)
      expect(body.announcementBanner).toStrictEqual(presentation)
      // The fixture server validates responses against the lexicon too.
      expect(
        app.bsky.unspecced.getAtmosphereExploreTab.announcementBanner.$matches(
          body.announcementBanner,
        ),
      ).toBe(true)
    })

    it('ignores the legacy singular worker input', async () => {
      await using fixture = await setup({ announcementBanner: curatedBanner })
      expect((await fixture.query()).body.announcementBanner).toBeUndefined()
    })

    it('prefers an eligible matching-location banner over later-expiring unrestricted ones', async () => {
      const banners = [
        banner('open', { endsAt: at(30 * day) }),
        banner('none'),
        banner('first-match', { locations: ['US'], endsAt: at(day) }),
        banner('second-match', { locations: ['US-WI'] }),
      ]
      expect(await pickBanner(banners, us)).toBe('first-match')
      expect(
        await pickBanner(banners, { 'x-atproto-bsky-geo-country': 'JP' }),
      ).toBe('none')
    })

    it('does not let ineligible targeted banners override an eligible unrestricted one', async () => {
      expect(
        await pickBanner(
          [
            banner('future', { locations: ['US'], startsAt: at(1) }),
            banner('expired', { locations: ['US'], endsAt: at(0) }),
            banner('off', { locations: ['US'], status: 'disabled' }),
            banner('open', { endsAt: at(day) }),
          ],
          us,
        ),
      ).toBe('open')
    })

    it('falls back to the eligible unrestricted banner with the furthest endsAt', async () => {
      expect(
        await pickBanner([
          banner('soon', { endsAt: at(day) }),
          banner('latest', { endsAt: at(3 * day), locations: [] }),
          banner('mid', { endsAt: at(2 * day) }),
          banner('future-latest', { startsAt: at(1), endsAt: at(9 * day) }),
          banner('expired-latest', { startsAt: at(-day), endsAt: at(-1) }),
          banner('disabled-latest', {
            status: 'disabled',
            endsAt: at(9 * day),
          }),
          banner('wrong-place', { locations: ['JP'], endsAt: at(9 * day) }),
        ]),
      ).toBe('latest')
    })

    it('chooses furthest unrestricted banner when other targeted banners do not match', async () => {
      expect(
        await pickBanner(
          [
            banner('jp', { locations: ['JP'], endsAt: at(30 * day) }),
            banner('us-ca', { locations: ['US-CA'], endsAt: at(30 * day) }),
            banner('short', { endsAt: at(day) }),
            banner('long', { endsAt: at(2 * day) }),
          ],
          us,
        ),
      ).toBe('long')
    })

    it('breaks equal expirations by worker order and ranks no expiration furthest', async () => {
      expect(
        await pickBanner([
          banner('a', { endsAt: at(day) }),
          banner('b', { endsAt: at(day) }),
        ]),
      ).toBe('a')
      expect(
        await pickBanner([
          banner('finite', { endsAt: at(100 * day) }),
          banner('missing'),
          banner('null', { endsAt: null }),
        ]),
      ).toBe('missing')
    })

    test.each([
      { note: 'start inclusive', extra: { startsAt: at(0) }, eligible: true },
      { note: 'before start', extra: { startsAt: at(1) }, eligible: false },
      { note: 'end exclusive', extra: { endsAt: at(0) }, eligible: false },
      { note: 'before end', extra: { endsAt: at(1) }, eligible: true },
      {
        note: 'null bounds',
        extra: { startsAt: null, endsAt: null },
        eligible: true,
      },
      {
        note: 'reversed window',
        extra: { startsAt: at(day), endsAt: at(-day) },
        eligible: false,
      },
      {
        note: 'empty window',
        extra: { startsAt: at(0), endsAt: at(0) },
        eligible: false,
      },
    ])('applies the scheduling window: $note', async ({ extra, eligible }) => {
      expect(await pickBanner([banner('b', extra)])).toBe(
        eligible ? 'b' : undefined,
      )
    })

    test.each([
      {
        locations: ['US'],
        headers: { 'x-atproto-bsky-geo-country': 'US' },
        match: true,
      },
      { locations: ['US'], headers: us, match: true },
      { locations: ['US-WI'], headers: us, match: true },
      {
        locations: ['US-WI'],
        headers: {
          'x-atproto-bsky-geo-country': 'US',
          'x-atproto-bsky-geo-region': 'US-WI',
        },
        match: true,
      },
      {
        locations: ['US-WI'],
        headers: { 'x-atproto-bsky-geo-country': 'US' },
        match: false,
      },
      {
        locations: ['US-WI'],
        headers: {
          'x-atproto-bsky-geo-country': 'US',
          'x-atproto-bsky-geo-region': 'CA',
        },
        match: false,
      },
      {
        locations: ['US-WI'],
        headers: {
          'x-atproto-bsky-geo-country': 'CA',
          'x-atproto-bsky-geo-region': 'WI',
        },
        match: false,
      },
      {
        locations: ['US'],
        headers: { 'x-atproto-bsky-geo-region': 'WI' },
        match: false,
      },
      { locations: ['JP'], headers: {}, match: false },
      { locations: ['JP'], headers: us, match: false },
    ])(
      'location $locations with $headers matches: $match',
      async ({ locations, headers, match }) => {
        // A wrong-location banner never leaks through, even as the only banner.
        expect(await pickBanner([banner('t', { locations })], headers)).toBe(
          match ? 't' : undefined,
        )
      },
    )

    test.each([{}, { locations: [] }])(
      'treats missing or empty locations as unrestricted: %j',
      async (extra) => {
        expect(await pickBanner([banner('open', extra)], {})).toBe('open')
        expect(await pickBanner([banner('open', extra)], us)).toBe('open')
      },
    )
  })

  it('accepts worker-shaped groups and ignores retired metadata', async () => {
    const metadata = { startsAt: null, endsAt: null, uris: ['ignored'] }
    await using fixture = await setup({
      ...curated,
      articles: [
        { canonicalUri: docUri, ...metadata },
        { canonicalUri: docUri, featured: true, tags: [], locations: [] },
        {
          canonicalUri: docUri,
          featured: false,
          tags: ['general'],
          ...metadata,
        },
      ],
      publications: [{ canonicalUri: pubUri, ...metadata }],
      photos: [{ canonicalUri: galleryUri, tags: ['general'] }],
      livestreams: [{ canonicalUri: liveUri, locations: [] }],
    })
    const { status, body } = await fixture.query()
    expect(status).toBe(200)
    expect(body.articles.items).toHaveLength(3)
    expect(body.publications.items).toHaveLength(1)
    expect(body.photos.items).toHaveLength(1)
    expect(body.livestreams.items).toHaveLength(1)
    expect(body.announcementBanner).toEqual(curatedBanner)
    expect(body.apps).toEqual(curated.apps)
    for (const key of lists.map(({ key }) => key))
      for (const item of body[key].items)
        expect(item).toEqual({ featured: false, view: expect.anything() })
  })

  test.each([
    ['articles', app.bsky.unspecced.getAtmosphereExploreTab.articleItem],
    [
      'publications',
      app.bsky.unspecced.getAtmosphereExploreTab.publicationItem,
    ],
    ['photos', app.bsky.unspecced.getAtmosphereExploreTab.galleryItem],
    ['livestreams', app.bsky.unspecced.getAtmosphereExploreTab.livestreamItem],
  ] as const)('requires featured on %s items', async (key, schema) => {
    await using fixture = await setup(curated)
    const { body } = await fixture.query()
    const item = body[key].items[0]
    expect(schema.$matches(item)).toBe(true)
    const { featured: _featured, ...withoutFeatured } = item
    expect(schema.$matches(withoutFeatured)).toBe(false)
  })

  describe('retired schedules and featured flags', () => {
    test.each([
      { note: 'active window', extra: { startsAt: at(-1), endsAt: at(1) } },
      { note: 'expired window', extra: { startsAt: at(-2), endsAt: at(-1) } },
      { note: 'future window', extra: { startsAt: at(1), endsAt: at(2) } },
      { note: 'raw featured flag', extra: { featured: true } },
      { note: 'malformed startsAt', extra: { startsAt: 'tomorrow' } },
      { note: 'malformed endsAt', extra: { endsAt: 1 } },
      { note: 'null dates', extra: { startsAt: null, endsAt: null } },
    ])(
      'does not reject, select on, or emit them in any other list: $note',
      async ({ extra }) => {
        using _now = vi.spyOn(Date, 'now').mockReturnValue(frozenNow)
        await using fixture = await setup({
          articles: [{ canonicalUri: docUri, ...extra }],
          publications: [{ canonicalUri: pubUri, ...extra }],
          photos: [{ canonicalUri: galleryUri, ...extra }],
        })
        const { status, body } = await fixture.query()
        expect(status).toBe(200)
        for (const { key } of unscheduledLists) {
          expect(body[key].items).toHaveLength(1)
          expect(body[key].items[0].featured).toBe(false)
        }
      },
    )
  })

  describe('livestream preview window', () => {
    const day = 24 * 60 * 60 * 1000
    const liveName = (name: string) =>
      atUri(author, streamLivestream.$type, name)

    async function setupStreams(
      entries: Record<string, unknown>[],
      lastSeenAt = at(0),
    ) {
      const fixture = await setup({
        livestreams: entries.map(({ name, ...schedule }) => ({
          canonicalUri: liveName(name as string),
          ...schedule,
        })),
      })
      for (const { name } of entries)
        fixture.records.set(
          liveName(name as string),
          streamLivestream.$build({
            title: name as string,
            createdAt: publishedAt,
            lastSeenAt,
          }),
        )
      return fixture
    }

    test.each([
      { note: 'preview start is inclusive', schedule: { previewAt: at(0) } },
      {
        note: 'preview takes precedence over an earlier start',
        schedule: { previewAt: at(1), startsAt: at(-1) },
        hidden: true,
      },
      {
        note: 'preview takes precedence over a later start',
        schedule: { previewAt: at(-1), startsAt: at(day) },
      },
      { note: 'start is the fallback bound', schedule: { startsAt: at(0) } },
      {
        note: 'future start without preview',
        schedule: { startsAt: at(1) },
        hidden: true,
      },
      {
        note: 'null preview falls back to a future start',
        schedule: { previewAt: null, startsAt: at(1) },
        hidden: true,
      },
      {
        note: 'end is exclusive',
        schedule: { previewAt: at(-1), endsAt: at(0) },
        hidden: true,
      },
      { note: 'before end', schedule: { endsAt: at(1) } },
      { note: 'no bounds', schedule: {} },
      {
        note: 'null bounds',
        schedule: { previewAt: null, startsAt: null, endsAt: null },
      },
    ])('shows only inside the window: $note', async ({ schedule, hidden }) => {
      using _now = vi.spyOn(Date, 'now').mockReturnValue(frozenNow)
      await using fixture = await setupStreams([{ name: 'live', ...schedule }])
      const { status, body } = await fixture.query()
      expect(status).toBe(200)
      expect(body.livestreams.items).toHaveLength(hidden ? 0 : 1)
    })

    it('filters hidden entries before selection, the cap, and hydration', async () => {
      using _now = vi.spyOn(Date, 'now').mockReturnValue(frozenNow)
      const hidden = Array.from({ length: 12 }, (_, i) => ({
        name: `hidden-${i}`,
        ...(i % 2 ? { startsAt: at(1) } : { endsAt: at(0) }),
      }))
      const shown = [{ name: 'shown-1' }, { name: 'shown-2', startsAt: at(-1) }]
      await using fixture = await setupStreams([...hidden, ...shown])
      using hydrate = vi.spyOn(
        fixture.hydrator,
        'hydrateEmbedExternalViewFromUris',
      )
      const { body } = await fixture.query()
      expect(hydrate.mock.calls[0][0]).toEqual(
        shown.map(({ name }) => liveName(name)),
      )
      expect(body.livestreams.items.map(({ view }) => view.title)).toEqual([
        'shown-1',
        'shown-2',
      ])
      for (const item of body.livestreams.items)
        expect(item.featured).toBe(false)
    })

    it('skips only entries with malformed dates', async () => {
      using _now = vi.spyOn(Date, 'now').mockReturnValue(frozenNow)
      await using fixture = await setupStreams([
        { name: 'bad-start', startsAt: 'tomorrow' },
        { name: 'bad-end', endsAt: 1 },
        { name: 'bad-preview', previewAt: '2026-10-01' },
        { name: 'ok' },
      ])
      const { status, body } = await fixture.query()
      expect(status).toBe(200)
      expect(body.livestreams.items.map(({ view }) => view.title)).toEqual([
        'ok',
      ])
    })

    it('keeps a previewed stream inactive despite a fresh heartbeat', async () => {
      using _now = vi.spyOn(Date, 'now').mockReturnValue(frozenNow)
      await using fixture = await setupStreams([
        { name: 'live', previewAt: at(-day), startsAt: at(1) },
      ])
      const { body } = await fixture.query()
      expect(body.livestreams.items[0].view).toMatchObject({
        title: 'live',
        active: false,
        startedAt: publishedAt,
      })
      expect(body.livestreams.items[0].featured).toBe(false)
    })

    test.each([
      { note: 'fresh heartbeat', lastSeenAt: at(0), active: true },
      { note: 'stale heartbeat', lastSeenAt: at(-3 * 60_000), active: false },
    ])(
      'defers to the shared heartbeat rule after startsAt: $note',
      async ({ lastSeenAt, active }) => {
        using _now = vi.spyOn(Date, 'now').mockReturnValue(frozenNow)
        await using fixture = await setupStreams(
          [{ name: 'live', previewAt: at(-day), startsAt: at(0) }],
          lastSeenAt,
        )
        const { body } = await fixture.query()
        expect(body.livestreams.items[0].view.active).toBe(active)
      },
    )

    it('keeps an ended stream inactive after startsAt', async () => {
      using _now = vi.spyOn(Date, 'now').mockReturnValue(frozenNow)
      await using fixture = await setupStreams([
        { name: 'live', startsAt: at(-1) },
      ])
      fixture.records.set(
        liveName('live'),
        streamLivestream.$build({
          title: 'live',
          createdAt: publishedAt,
          lastSeenAt: at(0),
          endedAt: at(0),
        }),
      )
      const { body } = await fixture.query()
      expect(body.livestreams.items[0].view).toMatchObject({
        active: false,
        endedAt: at(0),
      })
    })
  })

  describe('apps endpoint', () => {
    const apps = Array.from({ length: 12 }, (_, i) => ({
      id: `${i}`,
      category: i < 10 ? 'Social' : 'Writing',
      did: `did:plc:app${i}`,
    }))

    it('returns all apps in worker order, independently of article recommendations', async () => {
      await using fixture = await setup({ apps })
      fixture.setIrisGate()
      fixture.ctx.irisClient = undefined
      using external = vi.spyOn(
        fixture.hydrator,
        'hydrateEmbedExternalViewFromUris',
      )
      const { status, body } = await fixture.queryApps()
      expect(status).toBe(200)
      expect(body.apps.map(({ id }) => id)).toEqual(apps.map(({ id }) => id))
      expect(body.apps.every(({ profile }) => profile)).toBe(true)
      expect(external).not.toHaveBeenCalled()
      expect(fixture.iris.fetchMock).not.toHaveBeenCalled()
      expect(fixture.fetchMock).toHaveBeenCalledOnce()
      expect(new Request(...fixture.fetchMock.mock.calls[0]).url).toBe(service)
    })

    it('returns cards without requiring profiles', async () => {
      const cards = [{ id: 'one' }, { id: 'two' }]
      await using fixture = await setup({
        apps: [cards[0], { ...cards[1], did: null, profileUrl: null }],
      })
      using profiles = vi.spyOn(fixture.hydrator, 'hydrateProfilesDetailed')
      const { status, body } = await fixture.queryApps()
      expect(status).toBe(200)
      expect(body.apps).toEqual(cards)
      expect(profiles).not.toHaveBeenCalled()
    })

    test.each([
      { category: 'Writing', expected: ['10', '11'] },
      { category: 'writing', expected: [] },
      { category: 'unknown', expected: [] },
    ])(
      'filters category "$category" before hydration',
      async ({ category, expected }) => {
        await using fixture = await setup({ apps })
        using profiles = vi.spyOn(fixture.hydrator, 'hydrateProfilesDetailed')
        const { status, body } = await fixture.queryApps(true, { category })
        expect(status).toBe(200)
        expect(body.apps.map(({ id }) => id)).toEqual(expected)
        if (expected.length) {
          expect(profiles).toHaveBeenCalledOnce()
          expect(profiles.mock.calls[0][0]).toEqual(
            expected.map((id) => `did:plc:app${id}`),
          )
          expect(profiles.mock.calls[0][2]).toEqual({
            knownFollowersDids: expected.map((id) => `did:plc:app${id}`),
          })
        } else {
          expect(profiles).not.toHaveBeenCalled()
        }
      },
    )

    it('limits category values to 100 characters in params and cards', async () => {
      const category = 'a'.repeat(100)
      await using fixture = await setup({
        apps: [
          { id: 'valid', category },
          { id: 'oversized', category: `${category}a` },
        ],
      })
      const all = await fixture.queryApps()
      expect(all.status).toBe(200)
      expect(all.body.apps).toEqual([{ id: 'valid', category }])
      const filtered = await fixture.queryApps(false, { category })
      expect(filtered.status).toBe(200)
      expect(filtered.body.apps).toEqual(all.body.apps)
      expect(fixture.fetchMock).toHaveBeenCalledTimes(2)
      expect(
        (await fixture.queryApps(false, { category: `${category}a` })).status,
      ).toBe(400)
      expect(fixture.fetchMock).toHaveBeenCalledTimes(2)
    })

    it('skips invalid cards, strips upstream profile data, and keeps the ingestion bound', async () => {
      await using fixture = await setup({
        apps: [
          { id: 'invalid', did: 'invalid' },
          ...Array.from({ length: 100 }, (_, i) => ({
            id: `${i}`,
            profileUrl: 'https://example.com/profile',
            profile: { did: author, handle: 'injected.test' },
          })),
        ],
      })
      const { status, body } = await fixture.queryApps()
      expect(status).toBe(200)
      expect(body.apps).toEqual(
        Array.from({ length: 99 }, (_, i) => ({ id: `${i}` })),
      )
    })

    it('honors the Atmosphere feature gate before fetching', async () => {
      await using fixture = await setup({ apps }, false)
      expect((await fixture.queryApps()).status).toBe(403)
      expect(fixture.fetchMock).not.toHaveBeenCalled()
    })

    it('returns 501 when the worker is not configured', async () => {
      await using fixture = await setup({ apps })
      fixture.cfg.atmosphereExploreTabService = undefined
      expect((await fixture.queryApps()).status).toBe(501)
      expect(fixture.fetchMock).not.toHaveBeenCalled()
    })

    it('uses hydrated profile images and keeps editorial fallbacks when a profile is unavailable', async () => {
      const logo = 'https://example.com/logo.png'
      const banner = 'https://example.com/banner.png'
      const appDid = 'did:plc:app'
      const missingDid = 'did:plc:missing'
      await using fixture = await setup({
        apps: [appDid, missingDid].map((did) => ({
          did,
          logo,
          backgroundImage: banner,
          overlayColor: '#000000',
          textColor: '#ffffff',
        })),
      })
      const blob = {
        $type: 'blob',
        ref: parseCid(photoCid),
        mimeType: 'image/jpeg',
        size: 12,
      } as const
      fixture.actors.set(appDid, {
        profile: app.bsky.actor.profile.$build({ avatar: blob, banner: blob }),
      })
      fixture.actors.set(missingDid, { exists: false })
      const { status, body } = await fixture.queryApps()
      expect(status).toBe(200)
      const [hydrated, missing] = body.apps
      const images = new ImageUriBuilder('https://images.example.com')
      expect(hydrated.profile?.did).toBe(appDid)
      expect(hydrated.logo).toBe(
        images.getPresetUri('avatar', appDid, photoCid),
      )
      expect(hydrated.banner).toBe(
        images.getPresetUri('banner', appDid, photoCid),
      )
      expect(hydrated).not.toHaveProperty('backgroundImage')
      expect(missing).toEqual({ logo, banner })
    })
  })

  it('app profiles include known followers only for authenticated viewers', async () => {
    const appDid = 'did:plc:app'
    const known = 'did:plc:known'
    const blocked = 'did:plc:blocked'
    await using fixture = await setup({
      apps: [
        { id: 'one', did: appDid },
        { id: 'two', did: appDid },
      ],
    })
    fixture.knownFollowers.set(appDid, [known, blocked])
    fixture.blockedActors.add(blocked)
    const query = fixture.queryApps
    using sample = vi.spyOn(fixture.dataplane, 'sampleFollowsFollowing')
    const anonymous = await query()
    expect(anonymous.status).toBe(200)
    expect(anonymous.body.apps[0].profile?.viewer).toBeUndefined()
    expect(sample).not.toHaveBeenCalled()

    const { status, body } = await query(true)
    expect(status).toBe(200)
    expect(sample).toHaveBeenCalledOnce()
    expect(sample.mock.calls[0][0].targetDids).toEqual([appDid])
    for (const card of body.apps) {
      expect(card.profile?.viewer?.knownFollowers).toMatchObject({
        count: 2,
        followers: [{ did: known }],
      })
      expect(card.profile?.viewer?.knownFollowers?.followers).toHaveLength(1)
      expect(
        card.profile?.viewer?.knownFollowers?.followers[0].viewer
          ?.knownFollowers,
      ).toBeUndefined()
    }
  })

  describe('app profiles', () => {
    const images = new ImageUriBuilder('https://images.example.com')
    const blob = {
      $type: 'blob',
      ref: parseCid(photoCid),
      mimeType: 'image/jpeg',
      size: 12,
    } as const
    const appDid = (name: string) => `did:plc:${name}` as const
    const appProfile = (displayName: string, withImages = true) =>
      app.bsky.actor.profile.$build({
        displayName,
        ...(withImages ? { avatar: blob, banner: blob } : {}),
      })
    const overrides = {
      logo: 'https://example.com/override-logo.png',
      backgroundImage: 'https://example.com/override-bg.png',
    }
    const card = (id: string, extra: object = {}) => ({
      id,
      title: `App ${id}`,
      url: 'https://example.com/app',
      ...extra,
    })

    it('prefers profile images and preserves editorial metadata', async () => {
      const did = appDid('appone')
      const editorial = {
        id: 'one',
        title: 'Editorial title',
        description: 'Editorial description',
        url: 'https://example.com/one',
        category: 'Social',
        overlayColor: '#000000',
        textColor: '#ffffff',
        ...overrides,
      }
      await using fixture = await setup({
        apps: [
          {
            ...editorial,
            did,
            profileUrl: 'https://profile.example/one',
            profile: { did: 'did:plc:supplied', handle: 'supplied.test' },
          },
        ],
      })
      fixture.actors.set(did, {
        handle: 'appone.test',
        profile: appProfile('App One'),
      })
      const { status, body } = await fixture.query()
      expect(status).toBe(200)
      const [result] = body.apps
      const avatar = images.getPresetUri('avatar', did, photoCid)
      const banner = images.getPresetUri('banner', did, photoCid)
      expect(result).toEqual({
        ...editorial,
        logo: avatar,
        backgroundImage: banner,
        profile: expect.objectContaining({
          did,
          handle: 'appone.test',
          displayName: 'App One',
          avatar,
          banner,
          followersCount: 3,
          followsCount: 2,
          postsCount: 1,
        }),
      })
      expect(Object.keys(result).sort()).toEqual(
        [...Object.keys(editorial), 'profile'].sort(),
      )
    })

    it('hydrates unique selected DIDs once with the shared context', async () => {
      const names = ['a', 'b', 'c']
      await using fixture = await setup({
        apps: [
          ...Array.from({ length: 10 }, (_, i) =>
            card(`${i}`, { did: appDid(names[i % 3]) }),
          ),
          // Beyond the cap: never hydrated.
          card('11', { did: appDid('discarded') }),
        ],
        livestreams: [group(liveUri)],
      })
      for (const name of names)
        fixture.actors.set(appDid(name), { profile: appProfile(name) })
      using profiles = vi.spyOn(fixture.hydrator, 'hydrateProfilesDetailed')
      using external = vi.spyOn(
        fixture.hydrator,
        'hydrateEmbedExternalViewFromUris',
      )
      const { status, body } = await fixture.query(true)
      expect(status).toBe(200)
      expect(profiles).toHaveBeenCalledTimes(1)
      expect(profiles.mock.calls[0][0]).toEqual(names.map(appDid))
      expect(profiles.mock.calls[0][1]).toBe(external.mock.calls[0][1])
      expect(profiles.mock.calls[0][2]).toEqual({
        knownFollowersDids: names.map(appDid),
      })
      expect(body.apps).toHaveLength(10)
      expect(body.apps.map(({ profile }) => profile?.did)).toEqual(
        Array.from({ length: 10 }, (_, i) => appDid(names[i % 3])),
      )
    })

    it('does not hydrate profiles when no app has a DID', async () => {
      await using fixture = await setup(curated)
      using profiles = vi.spyOn(fixture.hydrator, 'hydrateProfilesDetailed')
      const { status, body } = await fixture.query()
      expect(status).toBe(200)
      expect(profiles).not.toHaveBeenCalled()
      expect(body.apps).toEqual(curated.apps)
    })

    it('only returns featured apps, but still lists them all in the apps endpoint', async () => {
      await using fixture = await setup({
        apps: [
          card('yes'),
          card('no', { featured: false }),
          card('missing', { featured: undefined }),
          card('string', { featured: 'true' }),
        ],
      })
      const { status, body } = await fixture.query()
      expect(status).toBe(200)
      expect(body.apps.map(({ id }) => id)).toEqual(['yes'])
      const all = await fixture.queryApps()
      expect(all.body.apps.map(({ id }) => id)).toEqual([
        'yes',
        'no',
        'missing',
        'string',
      ])
    })

    it('returns no apps when none are featured', async () => {
      await using fixture = await setup({
        apps: [card('no', { featured: false })],
      })
      const { status, body } = await fixture.query()
      expect(status).toBe(200)
      expect(body.apps).toEqual([])
    })

    it('keeps apps with a missing or null DID and drops a malformed one', async () => {
      const did = appDid('valid')
      await using fixture = await setup({
        apps: [
          card('missing', overrides),
          card('null', {
            did: null,
            profileUrl: null,
            ...overrides,
          }),
          card('invalid', { did: 'not-a-did' }),
          card('number', { did: 5 }),
          card('valid', { did }),
        ],
      })
      fixture.actors.set(did, { profile: appProfile('Valid') })
      using profiles = vi.spyOn(fixture.hydrator, 'hydrateProfilesDetailed')
      const { status, body } = await fixture.query()
      expect(status).toBe(200)
      expect(profiles.mock.calls[0][0]).toEqual([did])
      expect(body.apps.map(({ id }) => id)).toEqual([
        'missing',
        'null',
        'valid',
      ])
      expect(body.apps[0]).toEqual(card('missing', overrides))
      expect(body.apps[1]).toEqual(card('null', overrides))
      expect(body.apps[2].profile?.did).toBe(did)
    })

    it('keeps cards when profiles are unavailable or lack images', async () => {
      const [gone, down, labeled, bare, good] = [
        'gone',
        'down',
        'labeled',
        'bare',
        'good',
      ].map(appDid)
      await using fixture = await setup({
        apps: [gone, down, labeled, bare, good].map((did) =>
          card(did, { did, ...overrides }),
        ),
      })
      fixture.actors.set(gone, { exists: false })
      fixture.actors.set(down, { profile: appProfile('Down') })
      fixture.actors.set(labeled, { profile: appProfile('Labeled') })
      fixture.actors.set(bare, { profile: appProfile('Bare', false) })
      fixture.actors.set(good, { profile: appProfile('Good') })
      fixture.takenDownActors.add(down)
      fixture.labels.push({
        src: labeler,
        uri: labeled,
        val: '!takedown',
        cts: publishedAt,
      })
      const { status, body } = await fixture.query()
      expect(status).toBe(200)
      expect(body.apps.map(({ id }) => id)).toEqual([
        gone,
        down,
        labeled,
        bare,
        good,
      ])
      for (const result of body.apps.slice(0, 3)) {
        expect(result).toMatchObject(overrides)
        expect(result).not.toHaveProperty('profile')
      }
      expect(body.apps[3]).toMatchObject(overrides)
      expect(body.apps[3].profile).toMatchObject({ displayName: 'Bare' })
      expect(body.apps[3].profile).not.toHaveProperty('avatar')
      expect(body.apps[3].profile).not.toHaveProperty('banner')
      expect(body.apps[4].logo).toBe(
        images.getPresetUri('avatar', good, photoCid),
      )
    })

    it('applies standard viewer, label, and moderation behavior', async () => {
      const did = appDid('labeled')
      await using fixture = await setup({ apps: [card('one', { did })] })
      fixture.actors.set(did, { profile: appProfile('Labeled') })
      fixture.labels.push({
        src: labeler,
        uri: did,
        val: 'custom-label',
        cts: publishedAt,
      })
      const anonymous = (await fixture.query()).body.apps[0].profile
      expect(anonymous?.labels?.map(({ val }) => val)).toEqual(['custom-label'])
      expect(anonymous?.viewer).toBeUndefined()
      const authed = (await fixture.query(true)).body.apps[0].profile
      expect(authed?.labels?.map(({ val }) => val)).toEqual(['custom-label'])
      expect(authed?.viewer?.following).toBeTruthy()
    })
  })

  describe('selection before hydration', () => {
    const topics = { 'x-atproto-bsky-topics': ' news , ,news,sports' }
    const us = {
      'x-atproto-bsky-geo-country': 'US',
      'x-atproto-bsky-geo-region': 'WI',
    }

    async function selectedRoots(
      key: ListKey,
      entries: unknown[],
      locationHeaders: Partial<Record<string, string>> = {},
      headers: Partial<Record<string, string>> = {},
    ) {
      using _now = vi.spyOn(Date, 'now').mockReturnValue(frozenNow)
      await using fixture = await setup({ [key]: entries })
      using hydrate = vi.spyOn(
        fixture.hydrator,
        'hydrateEmbedExternalViewFromUris',
      )
      expect(
        (await fixture.query(false, {}, { ...locationHeaders, ...headers }))
          .status,
      ).toBe(200)
      return (
        hydrate.mock.calls.find(
          ([, , options]) => !options?.seenRecordKeys,
        )?.[0] ?? ([] as AtUriString[])
      )
    }

    test.each(lists)(
      'orders $key by location, topic, general, then untagged, stably',
      async ({ key, uriFor }) => {
        const u = (name: string) => uriFor(name)
        const entry = (name: string, extra: object) => ({
          canonicalUri: u(name),
          ...extra,
        })
        const entries = [
          entry('untagged', {}),
          entry('empty', { tags: [] }),
          entry('general', { tags: ['general'] }),
          entry('topic', { tags: ['news'], locations: [] }),
          entry('country', { tags: ['other'], locations: ['US'] }),
          entry('unrelated', { tags: ['other'] }),
          entry('multi-topic', { tags: ['general', 'sports', 'news'] }),
          entry('region', { locations: ['US-WI'] }),
          entry('wrong-topic', { tags: ['news'], locations: ['JP'] }),
          entry('wrong-general', { tags: ['general'], locations: ['JP'] }),
          entry('wrong-untagged', { locations: ['JP'] }),
          entry('wrong-region', { locations: ['US-CA'] }),
          entry('multi-location', {
            tags: ['news', 'general'],
            locations: ['JP', 'US'],
          }),
        ]
        expect(await selectedRoots(key, entries, us, topics)).toEqual(
          [
            'country',
            'region',
            'multi-location',
            'topic',
            'multi-topic',
            'general',
            'untagged',
            'empty',
          ].map(u),
        )
      },
    )

    test.each(lists)(
      'selects at most 10 $key before hydration without backfilling',
      async ({ key, uriFor }) => {
        const roots = Array.from({ length: 12 }, (_, i) => uriFor(`root-${i}`))
        // General entries fill the cap; a later location match outranks them.
        const entries = [
          ...roots
            .slice(0, 11)
            .map((uri) => ({ canonicalUri: uri, tags: ['general'] })),
          { canonicalUri: roots[11], locations: ['US'] },
        ]
        await using fixture = await setup({ [key]: entries })
        using hydrate = vi.spyOn(
          fixture.hydrator,
          'hydrateEmbedExternalViewFromUris',
        )
        using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
        expect((await fixture.query(false, {}, us)).status).toBe(200)
        const selected = [roots[11], ...roots.slice(0, 9)]
        expect(
          hydrate.mock.calls.filter(
            ([, , options]) => !options?.seenRecordKeys,
          ),
        ).toHaveLength(1)
        expect(hydrate.mock.calls[0][0]).toEqual(selected)
        expect(lookup.mock.calls[0][0].uris).toEqual(selected)
        const looked = lookup.mock.calls.flatMap(([params]) => params.uris)
        expect(looked).not.toContain(roots[9])
        expect(looked).not.toContain(roots[10])
      },
    )

    test.each(lists)(
      'lets a selected unavailable $key root consume its slot',
      async ({ key, uriFor, baseUri }) => {
        const missing = Array.from({ length: 10 }, (_, i) =>
          uriFor(`missing-${i}`),
        )
        await using fixture = await setup({
          [key]: [
            ...missing.map((uri) => ({ canonicalUri: uri })),
            { canonicalUri: baseUri },
          ],
        })
        using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
        const { status, body } = await fixture.query()
        expect(status).toBe(200)
        expect(body[key].items).toEqual([])
        expect(lookup.mock.calls[0][0].uris).toEqual(missing)
        expect(
          lookup.mock.calls.flatMap(([params]) => params.uris),
        ).not.toContain(baseUri)
      },
    )

    test.each(lists)(
      'renders a selected $key entry and keeps repeated worker entries',
      async ({ key, baseUri }) => {
        await using fixture = await setup({
          [key]: [
            { canonicalUri: baseUri, tags: ['news'] },
            { canonicalUri: baseUri, tags: ['other'] },
            { canonicalUri: baseUri, tags: ['general'] },
            { canonicalUri: baseUri },
          ],
        })
        using hydrate = vi.spyOn(
          fixture.hydrator,
          'hydrateEmbedExternalViewFromUris',
        )
        const { body } = await fixture.query(false, {}, topics)
        expect(hydrate.mock.calls[0][0]).toEqual([baseUri])
        expect(body[key].items).toHaveLength(3)
      },
    )

    test.each<{
      note: string
      headers: Record<string, string>
      expected: string[]
    }>([
      {
        note: 'missing header',
        headers: {},
        expected: ['general', 'untagged'],
      },
      {
        note: 'empty header',
        headers: { 'x-atproto-bsky-topics': ' , ,' },
        expected: ['general', 'untagged'],
      },
      {
        note: 'deprecated header only',
        headers: { 'x-bsky-topics': 'news' },
        expected: ['general', 'untagged'],
      },
      {
        note: 'exact, case-sensitive matches',
        headers: { 'x-atproto-bsky-topics': 'news' },
        expected: ['news', 'general', 'untagged'],
      },
      {
        note: 'trimmed and repeated tokens',
        headers: { 'x-atproto-bsky-topics': '\tNews ,, news ,news' },
        expected: ['news', 'News', 'general', 'untagged'],
      },
      {
        note: 'single tag with update timestamp',
        headers: { 'x-atproto-bsky-topics': 'news;2026-09-03T17:00:00.000Z' },
        expected: ['news', 'general', 'untagged'],
      },
      {
        note: 'last of several tags with update timestamp',
        headers: {
          'x-atproto-bsky-topics': 'sports,News;2026-09-03T17:00:00.000Z',
        },
        expected: ['News', 'general', 'untagged'],
      },
      {
        note: 'trimmed and repeated tokens with update timestamp',
        headers: {
          'x-atproto-bsky-topics': '\tNews ,, news ,news ; 2026-09-03',
        },
        expected: ['news', 'News', 'general', 'untagged'],
      },
      {
        note: 'malformed metadata is ignored, not parsed',
        headers: { 'x-atproto-bsky-topics': 'news;oops,News;extra' },
        expected: ['news', 'general', 'untagged'],
      },
      {
        note: 'empty tag list before metadata',
        headers: { 'x-atproto-bsky-topics': ';2026-09-03T17:00:00.000Z' },
        expected: ['general', 'untagged'],
      },
      {
        note: 'general as a requested topic',
        headers: { 'x-atproto-bsky-topics': 'general' },
        expected: ['general', 'untagged'],
      },
    ])('matches request topics: $note', async ({ headers, expected }) => {
      const entries = [
        { canonicalUri: liveUri, tags: [] },
        { canonicalUri: docUri, tags: ['general'] },
        { canonicalUri: pubUri, tags: ['news-today'] },
        { canonicalUri: galleryUri, tags: ['Newsletter'] },
        { canonicalUri: itemUri, tags: ['New'] },
        { canonicalUri: photoUri, tags: ['news'] },
        { canonicalUri: missingUri, tags: ['News'] },
      ]
      const names = new Map<AtUriString, string>([
        [liveUri, 'untagged'],
        [docUri, 'general'],
        [photoUri, 'news'],
        [missingUri, 'News'],
      ])
      const roots = await selectedRoots('articles', entries, {}, headers)
      expect(roots.map((uri) => names.get(uri))).toEqual(expected)
    })

    test.each([
      {
        locations: ['US'],
        headers: { 'x-atproto-bsky-geo-country': 'US' },
        match: true,
      },
      {
        locations: ['us'],
        headers: {
          'x-atproto-bsky-geo-country': 'us',
          'x-atproto-bsky-geo-region': 'wi',
        },
        match: true,
      },
      { locations: ['US'], headers: us, match: true },
      { locations: ['US-WI'], headers: us, match: true },
      {
        locations: ['US-WI'],
        headers: {
          'x-atproto-bsky-geo-country': 'US',
          'x-atproto-bsky-geo-region': 'US-WI',
        },
        match: true,
      },
      { locations: ['JP', 'US-WI'], headers: us, match: true },
      {
        locations: ['US'],
        headers: {
          'x-atproto-bsky-geo-country': 'US',
          'x-atproto-bsky-geo-region': 'CA-ON',
        },
        match: true,
      },
      {
        locations: ['US-WI'],
        headers: {
          'x-atproto-bsky-geo-country': 'US',
          'x-atproto-bsky-geo-region': 'CA-WI',
        },
        match: false,
      },
      {
        locations: ['US-WI'],
        headers: {
          'x-atproto-bsky-geo-country': 'US',
          'x-atproto-bsky-geo-region': 'US-CA',
        },
        match: false,
      },
      {
        locations: ['US-WI'],
        headers: { 'x-atproto-bsky-geo-country': 'US' },
        match: false,
      },
      {
        locations: ['US-WI'],
        headers: {
          'x-atproto-bsky-geo-country': 'CA',
          'x-atproto-bsky-geo-region': 'WI',
        },
        match: false,
      },
      {
        locations: ['US-WI'],
        headers: { 'x-atproto-bsky-geo-region': 'WI' },
        match: false,
      },
      {
        locations: ['US-WI'],
        headers: { 'x-atproto-bsky-geo-region': 'US-WI' },
        match: false,
      },
      {
        locations: ['US'],
        headers: { 'x-atproto-bsky-geo-region': 'WI' },
        match: false,
      },
      {
        locations: ['US-'],
        headers: {
          'x-atproto-bsky-geo-country': 'US',
          'x-atproto-bsky-geo-region': '',
        },
        match: false,
      },
      { locations: ['WI'], headers: us, match: false },
      { locations: ['JP'], headers: us, match: false },
      { locations: ['JP'], headers: {}, match: false },
      {
        locations: ['JP-13'],
        headers: {
          'x-atproto-bsky-geo-country': 'US',
          'x-atproto-bsky-geo-region': '13',
        },
        match: false,
      },
    ])(
      'location $locations with $headers matches: $match',
      async ({ locations, headers, match }) => {
        for (const key of lists.map((list) => list.key)) {
          const uri = lists.find((list) => list.key === key)!.uriFor('x')
          // Tags that would otherwise qualify never override a location miss.
          const entries = [
            { canonicalUri: uri, locations, tags: ['news'] },
            { canonicalUri: uri, locations, tags: ['general'] },
            { canonicalUri: uri, locations },
            { canonicalUri: uri, locations, tags: [] },
          ]
          expect(await selectedRoots(key, entries, headers, topics)).toEqual(
            match ? [uri] : [],
          )
        }
      },
    )

    it('treats missing or empty locations as unrestricted, not as a location match', async () => {
      const entries = [
        { canonicalUri: pubUri, locations: [] },
        { canonicalUri: docUri, tags: ['general'], locations: [] },
        { canonicalUri: liveUri, tags: ['news'] },
        { canonicalUri: galleryUri, locations: ['US'] },
      ]
      expect(await selectedRoots('articles', entries, us, topics)).toEqual([
        galleryUri,
        liveUri,
        docUri,
        pubUri,
      ])
      expect(await selectedRoots('articles', entries, {}, topics)).toEqual([
        liveUri,
        docUri,
        pubUri,
      ])
    })

    it('selects each list independently', async () => {
      await using fixture = await setup({
        articles: Array.from({ length: 11 }, (_, i) => ({
          canonicalUri: atUri(author, site.standard.document.$type, `a${i}`),
        })),
        publications: [{ canonicalUri: pubUri, locations: ['JP'] }],
        photos: [{ canonicalUri: galleryUri }],
        livestreams: [{ canonicalUri: liveUri, tags: ['other'] }],
      })
      using hydrate = vi.spyOn(
        fixture.hydrator,
        'hydrateEmbedExternalViewFromUris',
      )
      const { body } = await fixture.query(false, {}, us)
      expect(hydrate.mock.calls[0][0]).toEqual([
        ...Array.from({ length: 10 }, (_, i) =>
          atUri(author, site.standard.document.$type, `a${i}`),
        ),
        galleryUri,
      ])
      expect(body.publications.items).toEqual([])
      expect(body.photos.items).toHaveLength(1)
      expect(body.livestreams.items).toEqual([])
    })

    const active = { startsAt: at(-1), endsAt: at(1) }
    const expired = { startsAt: at(-2), endsAt: at(-1) }

    test.each(unscheduledLists)(
      'orders $key by bucket and ignores retired schedules before the cap',
      async ({ key, uriFor }) => {
        const u = (name: string) => uriFor(name)
        const entry = (name: string, extra: object) => ({
          canonicalUri: u(name),
          ...extra,
        })
        const entries = [
          entry('untagged', {}),
          entry('location', { locations: ['US'] }),
          entry('active-untagged', active),
          entry('active-general', { tags: ['general'], ...active }),
          entry('active-location', { locations: ['US-WI'], ...active }),
          entry('topic', { tags: ['news'] }),
          entry('active-wrong-location', {
            tags: ['news'],
            locations: ['JP'],
            ...active,
          }),
          entry('active-unrelated', { tags: ['other'], ...active }),
          entry('expired-topic', { tags: ['news'], ...expired }),
          entry('active-topic', { tags: ['sports'], ...active }),
        ]
        expect(await selectedRoots(key, entries, us, topics)).toEqual(
          [
            'location',
            'active-location',
            'topic',
            'expired-topic',
            'active-topic',
            'active-general',
            'untagged',
            'active-untagged',
          ].map(u),
        )
      },
    )

    test.each(unscheduledLists)(
      'does not let a later scheduled $key entry displace an earlier one',
      async ({ key, uriFor }) => {
        const roots = Array.from({ length: 11 }, (_, i) => uriFor(`root-${i}`))
        const entries = [
          ...roots.slice(0, 10).map((uri) => ({ canonicalUri: uri })),
          { canonicalUri: roots[10], ...active },
        ]
        expect(await selectedRoots(key, entries)).toEqual(roots.slice(0, 10))
      },
    )

    test.each(lists)(
      'does not backfill when selected $key roots are unavailable',
      async ({ key, uriFor, baseUri }) => {
        const missing = Array.from({ length: 10 }, (_, i) =>
          uriFor(`missing-${i}`),
        )
        await using fixture = await setup({
          [key]: [
            ...missing.map((uri) => ({ canonicalUri: uri })),
            { canonicalUri: baseUri },
          ],
        })
        using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
        const { status, body } = await fixture.query()
        expect(status).toBe(200)
        expect(body[key].items).toEqual([])
        expect(lookup.mock.calls[0][0].uris).toEqual(missing)
        expect(
          lookup.mock.calls.flatMap(([params]) => params.uris),
        ).not.toContain(baseUri)
      },
    )
  })

  it('uses viewer-specific profile state only on authenticated requests', async () => {
    await using fixture = await setup(curated)
    using relationships = vi.spyOn(fixture.dataplane, 'getRelationships')
    const anonymous = await fixture.query()
    expect(
      anonymous.body.articles.items[0].view.associatedProfiles?.[0].viewer,
    ).toBeUndefined()
    expect(relationships).not.toHaveBeenCalled()
    const authenticated = await fixture.query(true)
    expect(authenticated.status).toBe(200)
    expect(
      authenticated.body.articles.items[0].view.associatedProfiles?.[0].viewer
        ?.following,
    ).toBe(atUri(viewer, app.bsky.graph.follow.$type, 'follow'))
    expect(relationships.mock.calls[0][0].actorDid).toBe(viewer)
    expect(
      (fixture.fetchMock.mock.calls[1][0] as Request).headers.get(
        'authorization',
      ),
    ).toBeNull()
  })

  it('omits articles with unavailable publication dependencies', async () => {
    await using fixture = await setup({
      articles: [group(docUri)],
    })
    fixture.takenDown.add(pubUri)
    expect((await fixture.query()).body.articles.items).toEqual([])
    fixture.takenDown.clear()
    fixture.records.set(
      docUri,
      site.standard.document.$build({
        title: 'Wrong site',
        site: atUri(author, site.standard.publication.$type, 'other'),
        publishedAt,
      }),
    )
    expect((await fixture.query()).body.articles.items).toEqual([])
  })

  test.each([
    { note: 'automatically discovered', publications: [] },
    { note: 'explicitly in another group', publications: [group(pubUri)] },
  ])(
    'renders a canonical document root with its publication $note',
    async ({ publications }) => {
      await using fixture = await setup({
        articles: [group(docUri)],
        publications,
      })
      using dependencies = vi.spyOn(
        fixture.hydrator,
        'hydrateExternalViewDependencies',
      )
      const { status, body } = await fixture.query()

      expect(status).toBe(200)
      expect(
        dependencies.mock.calls.some(
          ([state]) => state.externalRecords?.get(pubUri)?.record,
        ),
      ).toBe(true)
      expect(body.articles.items).toHaveLength(1)
      expect(body.articles.items[0].view).toMatchObject({
        title: 'Article',
        uri: 'https://example.com/blog/story',
        publisher: { title: 'Publication', subscriptionCount: 4 },
      })
      expect(
        body.articles.items[0].view.associatedRefs?.map(({ uri }) => uri),
      ).toEqual([docUri, pubUri])
      expect(body.publications.items).toHaveLength(publications.length)
    },
  )

  test.each(['record', 'label', 'actor', 'block'] as const)(
    'omits moderated content: %s',
    async (kind) => {
      await using fixture = await setup(curated)
      if (kind === 'record') fixture.takenDown.add(docUri)
      if (kind === 'label')
        fixture.labels.push({
          src: labeler,
          uri: docUri,
          val: '!takedown',
          cts: publishedAt,
        })
      if (kind === 'actor') fixture.takenDownActors.add(author)
      if (kind === 'block') fixture.blockedActors.add(author)
      const { status, body } = await fixture.query(true)
      expect(status).toBe(200)
      expect(body.articles.items).toEqual([])
    },
  )

  it('hydrates URI-only gallery items without applying position defaults', async () => {
    await using fixture = await setup(curated)
    fixture.records.set(
      itemUri,
      grainGalleryItem.$build({
        gallery: galleryUri,
        item: photoUri,
        createdAt: publishedAt,
      }),
    )
    using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
    expect((await fixture.query()).body.photos.items).toHaveLength(1)
    expect(lookup).toHaveBeenCalledWith({ uris: [photoUri] })
    expect(fixture.records.get(itemUri)).not.toHaveProperty('position')
    fixture.takenDown.add(photoUri)
    expect((await fixture.query()).body.photos.items).toEqual([])
  })

  it('preserves gallery position ordering through nested hydration in mixed input', async () => {
    await using fixture = await setup(curated)
    const item2Uri = atUri(author, grainGalleryItem.$type, 'item2')
    const photo2Uri = atUri(author, grainPhoto.$type, 'photo2')
    fixture.records.set(itemUri, {
      ...fixture.records.get(itemUri)!,
      position: 1,
    })
    fixture.records.set(
      item2Uri,
      grainGalleryItem.$build({
        gallery: galleryUri,
        item: photo2Uri,
        position: 0,
        createdAt: publishedAt,
      }),
    )
    fixture.records.set(photo2Uri, {
      ...fixture.records.get(photoUri)!,
      alt: 'Earlier photo',
    })
    using backlinks = vi
      .spyOn(fixture.dataplane, 'getAtmosphereBacklinks')
      .mockImplementation(
        async ({ collection, targetUri }) =>
          new GetAtmosphereBacklinksResponse({
            backlinks:
              collection === grainGalleryItem.$type && targetUri === galleryUri
                ? [{ uri: itemUri }, { uri: item2Uri }]
                : [],
          }),
      )

    const { status, body } = await fixture.query()
    expect(status).toBe(200)
    expect(body.articles.items).toHaveLength(2)
    expect(body.publications.items).toHaveLength(1)
    expect(body.livestreams.items).toHaveLength(1)
    expect(
      body.photos.items[0].view.items.map(
        (item) =>
          app.bsky.embed.external.viewGalleryImage.$ifMatches(item)?.alt,
      ),
    ).toEqual(['Earlier photo', 'A photo'])
    expect(
      body.photos.items[0].view.associatedRefs?.map(({ uri }) => uri),
    ).toEqual([galleryUri, item2Uri, photo2Uri, itemUri, photoUri])
    expect(backlinks).toHaveBeenCalledWith({
      targetUri: galleryUri,
      collection: grainGalleryItem.$type,
      limit: 10,
    })
  })

  it('rejects gallery item shapes outside the canonical lexicon', async () => {
    await using fixture = await setup(curated)
    fixture.records.set(itemUri, {
      ...fixture.records.get(itemUri)!,
      item: { uri: photoUri, cid },
    })
    using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
    expect((await fixture.query()).body.photos.items).toEqual([])
    expect(lookup.mock.calls.flatMap(([params]) => params.uris)).not.toContain(
      photoUri,
    )
  })

  it('keeps loose documents, but skips invalid canonical roots and invalid records', async () => {
    await using fixture = await setup({
      articles: [
        group(docUri),
        { canonicalUri: 'bad', uris: [docUri] },
        { canonicalUri: null, uris: [docUri] },
      ],
    })
    fixture.records.set(
      docUri,
      site.standard.document.$build({
        title: 'Loose',
        site: 'https://example.com',
        path: '/loose',
        publishedAt,
      }),
    )
    const { body } = await fixture.query()
    expect(body.articles.items).toHaveLength(1)
    expect(body.articles.items[0].view.uri).toBe('https://example.com/loose')
    expect(body.articles.items[0].view.publisher).toBeUndefined()
    fixture.records.set(docUri, {
      $type: site.standard.document.$type,
      title: 42,
      site: pubUri,
    })
    expect((await fixture.query()).body.articles.items).toEqual([])
  })

  it('uses bounded, deduplicated subscriber previews and no article previews', async () => {
    await using fixture = await setup({ articles: [group(docUri)] })
    const subscription = (did: DidString, rkey: string) =>
      atUri(did, site.standard.graph.subscription.$type, rkey)
    using backlinks = vi
      .spyOn(fixture.dataplane, 'getAtmosphereBacklinks')
      .mockImplementation(
        async ({ collection }) =>
          new GetAtmosphereBacklinksResponse({
            backlinks:
              collection === site.standard.graph.subscription.$type
                ? [
                    { uri: subscription('did:plc:z', 'one') },
                    { uri: subscription('did:plc:a', 'one') },
                    { uri: subscription('did:plc:a', 'two') },
                  ]
                : [],
          }),
      )
    for (const [did, rkey] of [
      ['did:plc:z', 'one'],
      ['did:plc:a', 'one'],
      ['did:plc:a', 'two'],
    ] as const) {
      fixture.records.set(
        subscription(did, rkey),
        site.standard.graph.subscription.$build({ publication: pubUri }),
      )
    }
    using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
    const { body } = await fixture.query()
    expect(lookup).toHaveBeenCalledWith({
      uris: [
        subscription('did:plc:z', 'one'),
        subscription('did:plc:a', 'one'),
        subscription('did:plc:a', 'two'),
      ],
    })
    const view = body.articles.items[0].view
    expect(view).not.toHaveProperty('likers')
    expect(view.publisher?.subscribers?.map(({ did }) => did)).toEqual([
      'did:plc:a',
      'did:plc:z',
    ])
    expect(
      backlinks.mock.calls.map(([params]) => params.collection),
    ).not.toContain(site.standard.graph.recommend.$type)
    expect(
      backlinks.mock.calls
        .filter(
          ([params]) =>
            params.collection === site.standard.graph.subscription.$type,
        )
        .every(([params]) => params.limit === 3),
    ).toBe(true)
    for (const [uri, record] of fixture.records) {
      if (site.standard.graph.subscription.$isTypeOf(record)) {
        fixture.takenDown.add(uri)
      }
    }
    const moderated = (await fixture.query()).body.articles.items[0].view
    expect(moderated.publisher?.subscribers).toEqual([])
    expect(moderated.likeCount).toBe(7)
    expect(moderated.publisher?.subscriptionCount).toBe(4)
  })

  it('rejects gallery items associated with a different gallery', async () => {
    await using fixture = await setup(curated)
    fixture.records.set(
      itemUri,
      grainGalleryItem.$build({
        gallery: atUri(author, grainGallery.$type, 'other'),
        item: photoUri,
        position: 0,
        createdAt: publishedAt,
      }),
    )
    expect((await fixture.query()).body.photos.items).toEqual([])
  })

  it('returns ended livestreams with their end timestamp', async () => {
    await using fixture = await setup(curated)
    fixture.records.set(
      liveUri,
      streamLivestream.$build({
        title: 'Ended',
        url: 'https://stream.place/author',
        createdAt: publishedAt,
        endedAt: publishedAt,
      }),
    )
    expect(
      (await fixture.query()).body.livestreams.items[0].view,
    ).toMatchObject({
      active: false,
      endedAt: publishedAt,
    })
  })

  test.each([
    { lastSeenAt: undefined, endedAt: undefined, active: true },
    {
      lastSeenAt: toDatetimeString(Date.parse(publishedAt) - 3 * 60_000),
      endedAt: undefined,
      active: false,
    },
    { lastSeenAt: publishedAt, endedAt: undefined, active: true },
    {
      lastSeenAt: publishedAt,
      endedAt: toDatetimeString(Date.parse(publishedAt) + 60_000),
      active: true,
    },
    { lastSeenAt: publishedAt, endedAt: publishedAt, active: false },
  ] as const)(
    'uses shared livestream liveness: lastSeenAt=$lastSeenAt, endedAt=$endedAt',
    async ({ lastSeenAt, endedAt, active }) => {
      using now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(publishedAt))
      await using fixture = await setup({ livestreams: [group(liveUri)] })
      fixture.records.set(
        liveUri,
        streamLivestream.$build({
          title: 'Stream',
          createdAt: publishedAt,
          lastSeenAt,
          endedAt,
        }),
      )
      expect(
        (await fixture.query()).body.livestreams.items[0].view,
      ).toMatchObject({
        uri: liveUri,
        active,
      })
      expect(now).toHaveBeenCalled()
    },
  )

  it('returns empty sections for absent config sections', async () => {
    await using fixture = await setup()
    using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
    expect(await fixture.query()).toEqual({
      status: 200,
      body: {
        articles: { items: [] },
        publications: { items: [] },
        photos: { items: [] },
        livestreams: { items: [] },
        apps: [],
      },
    })
    expect(lookup).not.toHaveBeenCalled()
  })

  describe('best-effort ingestion', () => {
    const bad = [
      'not-an-object',
      null,
      7,
      [],
      { canonicalUri: 'x', tags: 'general' },
      { canonicalUri: 'x', tags: [1] },
      { canonicalUri: 'x', tags: ['x'.repeat(129)] },
      { canonicalUri: 'x', tags: Array.from({ length: 101 }, () => 'a') },
      { canonicalUri: 'x', tags: null },
      { canonicalUri: 'x', locations: 'US' },
      { canonicalUri: 'x', locations: [null] },
      { canonicalUri: 'x', locations: ['U'.repeat(17)] },
      { canonicalUri: 'x', locations: Array.from({ length: 101 }, () => 'US') },
    ]

    describe.each(lists)('$key', ({ key, baseUri }) => {
      test.each(bad.map((entry, i) => [i, entry] as const))(
        'skips malformed entry %i and keeps its valid siblings',
        async (_, entry) => {
          const fixed =
            entry && typeof entry === 'object' && !Array.isArray(entry)
              ? { ...entry, canonicalUri: baseUri }
              : entry
          await using fixture = await setup({
            [key]: [fixed, group(baseUri), fixed],
          })
          using hydrate = vi.spyOn(
            fixture.hydrator,
            'hydrateEmbedExternalViewFromUris',
          )
          const { status, body } = await fixture.query()
          expect(status).toBe(200)
          expect(body[key].items).toHaveLength(1)
          expect(hydrate.mock.calls[0][0]).toEqual([baseUri])
        },
      )

      it('examines only the first 100 entries', async () => {
        await using fixture = await setup({
          [key]: [...Array.from({ length: 100 }, () => 'bad'), group(baseUri)],
        })
        using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
        const { status, body } = await fixture.query()
        expect(status).toBe(200)
        expect(body[key].items).toEqual([])
        expect(lookup).not.toHaveBeenCalled()
      })

      it('does not reject more than 100 valid entries', async () => {
        await using fixture = await setup({
          [key]: Array.from({ length: 150 }, () => group(baseUri)),
        })
        const { status, body } = await fixture.query()
        expect(status).toBe(200)
        expect(body[key].items).toHaveLength(10)
      })
    })

    it('treats missing, non-array, and malformed sections as empty without clearing others', async () => {
      await using fixture = await setup({
        articles: 'articles',
        publications: { 0: group(pubUri) },
        photos: null,
        livestreams: [group(liveUri)],
        apps: 5,
        announcementBanners: 'banner',
      })
      const { status, body } = await fixture.query()
      expect(status).toBe(200)
      expect(body.articles.items).toEqual([])
      expect(body.publications.items).toEqual([])
      expect(body.photos.items).toEqual([])
      expect(body.livestreams.items).toHaveLength(1)
      expect(body.apps).toEqual([])
      expect(body.announcementBanner).toBeUndefined()
    })

    test.each([null, [], 'text', 7, true])(
      'returns empty sections for a decoded non-object body: %j',
      async (config) => {
        await using fixture = await setup(config)
        using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
        expect(await fixture.query()).toEqual({
          status: 200,
          body: {
            articles: { items: [] },
            publications: { items: [] },
            photos: { items: [] },
            livestreams: { items: [] },
            apps: [],
          },
        })
        expect(lookup).not.toHaveBeenCalled()
      },
    )

    describe('apps', () => {
      const app = (n: number) => ({
        id: `app-${n}`,
        title: `App ${n}`,
        url: 'https://example.com/app',
      })

      it('skips malformed app cards, keeping valid ones in order', async () => {
        await using fixture = await setup({
          apps: [
            app(1),
            { url: 123 },
            null,
            'app',
            { ...app(2), url: 5 },
            app(3),
          ],
        })
        const { status, body } = await fixture.query()
        expect(status).toBe(200)
        expect(body.apps).toEqual([app(1), app(3)])
      })

      it('examines only the first 100 app entries', async () => {
        await using fixture = await setup({
          apps: [...Array.from({ length: 100 }, () => 'bad'), app(1)],
        })
        const { status, body } = await fixture.query()
        expect(status).toBe(200)
        expect(body.apps).toEqual([])
      })
    })

    describe('announcement banners', () => {
      const banner = (id: string, extra: object = {}) => ({
        id,
        status: 'enabled',
        ...extra,
      })
      const us = {
        'x-atproto-bsky-geo-country': 'US',
        'x-atproto-bsky-geo-region': 'WI',
      }
      const malformed = [
        { status: 'enabled', title: 123 },
        { id: 'x', status: 'enabled', title: 123 },
        { id: 'x', status: 'enabled', url: 'not a uri' },
        { id: 'x', title: 'No status' },
        { id: 'x', status: 1 },
        { id: 'x', status: 'x'.repeat(129) },
        { id: 'x', status: 'enabled', startsAt: 'tomorrow' },
        { id: 'x', status: 'enabled', endsAt: 1 },
        { id: 'x', status: 'enabled', locations: 'US' },
        { id: 'x', status: 'enabled', locations: [1] },
        { id: 'x', status: 'enabled', locations: ['U'.repeat(17)] },
        null,
        'banner',
      ]

      async function pick(banners: unknown, headers = {}) {
        await using fixture = await setup({
          announcementBanners: banners,
          articles: [group(docUri)],
        })
        const { status, body } = await fixture.query(false, {}, headers)
        expect(status).toBe(200)
        // Nonbanner content always survives bad banners.
        expect(body.articles.items).toHaveLength(1)
        return body.announcementBanner?.id
      }

      test.each(malformed.map((entry, i) => [i, entry] as const))(
        'keeps a valid banner despite malformed later banner %i',
        async (_, entry) => {
          expect(await pick([banner('valid'), entry])).toBe('valid')
        },
      )

      test.each(malformed.map((entry, i) => [i, entry] as const))(
        'lets a valid alternative win over malformed preferred banner %i',
        async (_, entry) => {
          const preferred =
            entry && typeof entry === 'object'
              ? { locations: ['US'], ...entry }
              : entry
          const expected = 'unrestricted'
          expect(await pick([preferred, banner(expected)], us)).toBe(expected)
          expect(
            await pick(
              [preferred, banner('targeted', { locations: ['US'] })],
              us,
            ),
          ).toBe('targeted')
        },
      )

      it('omits the banner when every banner is malformed', async () => {
        expect(await pick(malformed)).toBeUndefined()
      })
    })
  })

  it('rejects oversized decoded bodies even without Content-Length', async () => {
    await using fixture = await setup()
    fixture.fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify({ padding: 'x'.repeat(512 * 1024) })),
    )
    expect((await fixture.query()).status).toBe(502)
    expect((await fixture.queryApps()).status).toBe(502)
  })

  test.each(['http', 'json', 'network', 'timeout'] as const)(
    'maps upstream failures: %s',
    async (failure) => {
      await using fixture = await setup()
      fixture.fetchMock.mockImplementation(async () => {
        if (failure === 'http') return new Response('', { status: 503 })
        if (failure === 'json') return new Response('{')
        if (failure === 'timeout')
          throw new DOMException('Timed out', 'TimeoutError')
        throw new TypeError('Network failure')
      })
      expect((await fixture.query()).status).toBe(
        failure === 'timeout' ? 504 : 502,
      )
      expect((await fixture.queryApps()).status).toBe(
        failure === 'timeout' ? 504 : 502,
      )
    },
  )

  it('is unavailable without the configured service URL', async () => {
    await using fixture = await setup()
    fixture.cfg.atmosphereExploreTabService = undefined
    expect((await fixture.query()).status).toBe(501)
    expect(fixture.fetchMock).not.toHaveBeenCalled()
  })

  it('reads the service URL from BSKY_ATMOSPHERE_EXPLORE_TAB_SERVICE', () => {
    vi.stubEnv('BSKY_ATMOSPHERE_EXPLORE_TAB_SERVICE', service)
    vi.stubEnv('BSKY_BSYNC_URL', 'http://localhost:3000')
    vi.stubEnv('MOD_SERVICE_DID', labeler)
    try {
      expect(
        ServerConfig.readEnv({ dataplaneUrls: ['http://localhost:3001'] })
          .atmosphereExploreTabService,
      ).toBe(service)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

type Fixture = Awaited<ReturnType<typeof setup>>

const articleUris = (...uris: string[]) => uris.map((uri) => ({ uri }))
// Worker article content that must never matter once Iris is the source.
const conflictingArticles = [group(missingUri), group(doc2Uri)]
const sections = ['articles', 'publications', 'photos', 'livestreams'] as const

async function setupIris(
  uris: string[] = [],
  config: Record<string, unknown> = {},
  recIdStr = 'rec-1',
) {
  const fixture = await setup({ articles: conflictingArticles, ...config })
  fixture.setIrisGate()
  fixture.iris.response = { articles: articleUris(...uris), recIdStr }
  return fixture
}

function irisRequests(fixture: Fixture) {
  return fixture.iris.fetchMock.mock.calls.map(
    ([input, init]) => new Request(input, init),
  )
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => (resolve = res))
  return { promise, resolve }
}

describe('Atmosphere Explore list ordering and caps', () => {
  const active = { startsAt: at(-1), endsAt: at(1) }
  const names = ['f1', 'f2', 'n1', 'n2']
  const titleField = {
    articles: 'title',
    publications: 'name',
    livestreams: 'title',
  } as const

  const rootOf = (view: { associatedRefs?: { uri: string }[] }) =>
    view.associatedRefs?.[0]?.uri

  it('shuffles each selected list before hydration', async () => {
    using _now = vi.spyOn(Date, 'now').mockReturnValue(frozenNow)
    // Index 0 rotates each list left once; publications also rotate before selection.
    // Retired schedules on the `f` entries must not change that order.
    using _random = vi.spyOn(Math, 'random').mockReturnValue(0)
    await using fixture = await setup(
      Object.fromEntries(
        lists.map(({ key, uriFor }) => [
          key,
          names.map((name) => ({
            canonicalUri: uriFor(name),
            ...(name.startsWith('f') ? active : {}),
          })),
        ]),
      ),
    )
    for (const { key, baseUri, uriFor } of lists) {
      if (key === 'photos') continue
      for (const name of names)
        fixture.records.set(uriFor(name), {
          ...fixture.records.get(baseUri)!,
          [titleField[key]]: name,
        })
    }
    using hydrate = vi.spyOn(
      fixture.hydrator,
      'hydrateEmbedExternalViewFromUris',
    )
    const { status, body } = await fixture.query()
    expect(status).toBe(200)

    const expected = (key: ListKey) =>
      key === 'publications'
        ? ['n1', 'n2', 'f1', 'f2']
        : ['f2', 'n1', 'n2', 'f1']
    expect(hydrate.mock.calls[0][0]).toEqual(
      lists.flatMap(({ key, uriFor }) =>
        expected(key).map((name) => uriFor(name)),
      ),
    )
    for (const { key, uriFor } of lists) {
      if (key === 'photos') continue
      const items = body[key].items
      expect(items.map(({ view }) => rootOf(view))).toEqual(
        expected(key).map((name) => uriFor(name)),
      )
    }
  })

  it('samples publications from the full list before the selection cap', async () => {
    const roots = Array.from({ length: 12 }, (_, i) =>
      atUri(author, site.standard.publication.$type, `publication-${i}`),
    )
    await using fixture = await setup({ publications: roots.map(group) })
    for (const [i, uri] of roots.entries()) {
      fixture.records.set(uri, {
        ...fixture.records.get(pubUri)!,
        name: `Publication ${i}`,
      })
    }
    using hydrate = vi.spyOn(
      fixture.hydrator,
      'hydrateEmbedExternalViewFromUris',
    )
    const first = await fixture.query()
    expect(first.status).toBe(200)
    expect(
      first.body.publications.items.map(({ view }) => rootOf(view)),
    ).toEqual(roots.slice(0, 10))

    // Swap the last candidate into the first slot; all other swaps are no-ops.
    using _random = vi
      .spyOn(Math, 'random')
      .mockReturnValue(1 - Number.EPSILON)
      .mockReturnValueOnce(0)
    const second = await fixture.query()
    const expected = [roots[11], ...roots.slice(1, 10)]
    expect(second.status).toBe(200)
    expect(
      second.body.publications.items.map(({ view }) => rootOf(view)),
    ).toEqual(expected)
    expect(hydrate).toHaveBeenLastCalledWith(expected, expect.anything(), {
      knownInteractors: true,
    })
  })

  it('shuffles Iris articles', async () => {
    using _random = vi.spyOn(Math, 'random').mockReturnValue(0)
    await using fixture = await setupIris([docUri, doc2Uri, docUri], {}, '9')
    using hydrate = vi.spyOn(
      fixture.hydrator,
      'hydrateEmbedExternalViewFromUris',
    )
    const { body } = await fixture.query()
    // [docUri, doc2Uri, docUri] -> [doc2Uri, docUri, docUri] under index 0.
    expect(hydrate.mock.calls[0][0]).toEqual([doc2Uri, docUri])
    expect(body.articles.items.map(({ view }) => rootOf(view))).toEqual([
      doc2Uri,
      docUri,
      docUri,
    ])
    expect(body.articles.recIdStr).toBe('9')
    for (const item of body.articles.items) expect(item.featured).toBe(false)
  })

  it('returns at most 10 apps in worker order without hydrating them', async () => {
    const apps = Array.from({ length: 12 }, (_, i) => ({
      ...curated.apps[0],
      title: `App ${i}`,
    }))
    await using fixture = await setup({ apps })
    using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
    const { status, body } = await fixture.query()
    expect(status).toBe(200)
    expect(body.apps).toEqual(apps.slice(0, 10))
    expect(lookup).not.toHaveBeenCalled()
  })
})

describe('Atmosphere Explore article source (gate off)', () => {
  it('uses worker-curated articles without touching Iris or its client', async () => {
    await using fixture = await setup(curated)
    fixture.ctx.irisClient = undefined
    const { status, body } = await fixture.query(true)
    expect(status).toBe(200)
    expect(body.articles.items).toHaveLength(2)
    expect(fixture.fetchMock).toHaveBeenCalledOnce()
    expect(fixture.iris.fetchMock).not.toHaveBeenCalled()
    for (const section of sections) {
      expect(body[section]).not.toHaveProperty('recIdStr')
    }
  })

  it('stays off when only the endpoint gate is enabled, even with Iris configured', async () => {
    await using fixture = await setup(curated)
    const { status, body } = await fixture.query(true)
    expect(status).toBe(200)
    expect(body.articles.items).toHaveLength(2)
    expect(fixture.iris.fetchMock).not.toHaveBeenCalled()
  })

  it('does not fetch Iris when the gate is explicitly off', async () => {
    await using fixture = await setup(curated)
    using scope = fixture.setIrisGate(false)
    expect((await fixture.query()).status).toBe(200)
    expect(scope).toHaveBeenCalledOnce()
    expect(fixture.iris.fetchMock).not.toHaveBeenCalled()
  })

  test.each([
    {
      name: 'authenticated with device and session',
      authenticated: true,
      headers: { 'x-atproto-device-id': 'dev', 'x-atproto-session-id': 'sess' },
      expected: { did: viewer, deviceId: 'dev', sessionId: 'sess' },
    },
    {
      name: 'anonymous with device and session',
      authenticated: false,
      headers: { 'x-atproto-device-id': 'dev', 'x-atproto-session-id': 'sess' },
      expected: { did: undefined, deviceId: 'dev', sessionId: 'sess' },
    },
    {
      name: 'anonymous without analytics headers',
      authenticated: false,
      headers: {},
      expected: {
        did: undefined,
        deviceId: expect.stringMatching(/^anon-/),
        sessionId: expect.stringMatching(/^anon-/),
      },
    },
  ])(
    'evaluates the gate once, scoped to the request: $name',
    async ({ authenticated, headers, expected }) => {
      await using fixture = await setup()
      using scope = fixture.setIrisGate(false)
      using hydrate = vi.spyOn(
        fixture.hydrator,
        'hydrateEmbedExternalViewFromUris',
      )
      expect((await fixture.query(authenticated, {}, headers)).status).toBe(200)
      expect(scope).toHaveBeenCalledOnce()
      expect(scope.mock.calls[0][0]).toEqual(expected)
      // The same scoped client is shared with hydration.
      expect(hydrate.mock.calls[0][1].features.checkGate(Gate.AATest)).toBe(
        false,
      )
    },
  )
})

describe('Atmosphere Explore article source (gate on)', () => {
  it('validates Iris responses even when shared-client validation is off', async () => {
    await using fixture = await setupIris([docUri])
    const client = fixture.ctx.irisClient
    if (!client) throw new Error('Expected configured Iris client')
    using call = vi.spyOn(client, 'call')

    expect((await fixture.query()).status).toBe(200)
    expect(call).toHaveBeenCalledExactlyOnceWith(
      app.bsky.unspecced.getAtmosphereExploreArticleRecommendations,
      { limit: 10, viewer: undefined },
      {
        headers: expect.any(Object),
        signal: expect.any(AbortSignal),
        validateResponse: true,
      },
    )
    expect(client.xrpcDefaults.validateResponse).toBe(false)
  })

  it('uses Iris as the exclusive article source', async () => {
    await using fixture = await setupIris(
      [doc2Uri, docUri, doc2Uri],
      curated,
      '4242',
    )
    using hydrate = vi.spyOn(
      fixture.hydrator,
      'hydrateEmbedExternalViewFromUris',
    )
    using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
    const { status, body } = await fixture.query()

    expect(status).toBe(200)
    expect(fixture.fetchMock).toHaveBeenCalledOnce()
    expect(fixture.iris.fetchMock).toHaveBeenCalledOnce()
    // Presentation keeps duplicates; hydration roots are deduplicated, and
    // worker-only article roots are never hydrated.
    expect(body.articles.items.map(({ view }) => view.title)).toEqual([
      'Second article',
      'Article',
      'Second article',
    ])
    expect(hydrate).toHaveBeenCalledWith(
      [doc2Uri, docUri, pubUri, galleryUri, liveUri],
      expect.objectContaining({ viewer: null }),
      { knownInteractors: true },
    )
    expect(
      hydrate.mock.calls.filter(([, , options]) => !options?.seenRecordKeys),
    ).toHaveLength(1)
    expect(lookup.mock.calls.flatMap(([params]) => params.uris)).not.toContain(
      missingUri,
    )
    expect(body.articles.recIdStr).toBe('4242')
    for (const section of ['publications', 'photos', 'livestreams'] as const) {
      expect(body[section]).not.toHaveProperty('recIdStr')
    }
    expect(body).not.toHaveProperty('recIdStr')
    expect(body.articles.items.some((item) => 'recIdStr' in item)).toBe(false)
    // Other sections are unchanged worker content.
    expect(body.publications.items).toHaveLength(1)
    expect(body.photos.items).toHaveLength(1)
    expect(body.livestreams.items).toHaveLength(1)
    expect(body.announcementBanner).toEqual(curatedBanner)
    expect(body.apps).toEqual(curated.apps)
  })

  it('ignores worker article selection and hydration', async () => {
    await using fixture = await setupIris([docUri], {
      articles: Array.from({ length: 6 }, () => group(doc2Uri)),
    })
    using hydrate = vi.spyOn(
      fixture.hydrator,
      'hydrateEmbedExternalViewFromUris',
    )
    using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
    const { status, body } = await fixture.query()
    expect(status).toBe(200)
    expect(hydrate.mock.calls[0][0]).toEqual([docUri])
    expect(lookup.mock.calls.flatMap(([params]) => params.uris)).not.toContain(
      doc2Uri,
    )
    expect(body.articles.items).toHaveLength(1)
    expect(body.articles.items[0].view.title).toBe('Article')
  })

  it('drops malformed worker apps and non-article entries without failing', async () => {
    const goodApp = { id: 'ok', title: 'OK', url: 'https://example.com/ok' }
    await using fixture = await setupIris([docUri], {
      apps: [{ url: 123 }, goodApp],
      publications: ['bad', group(pubUri)],
    })
    const { status, body } = await fixture.query()
    expect(status).toBe(200)
    expect(body.apps).toEqual([goodApp])
    expect(body.publications.items).toHaveLength(1)
    expect(body.articles.items).toHaveLength(1)
  })

  test.each(['garbage', null, [null, { tags: 5 }, 'x'], { a: 1 }])(
    'ignores malformed worker articles: %j',
    async (articles) => {
      await using fixture = await setupIris([docUri], { articles })
      const { status, body } = await fixture.query()
      expect(status).toBe(200)
      expect(body.articles.items).toHaveLength(1)
    },
  )

  it('caps Iris articles at 10 while selecting other sections locally', async () => {
    const ten = Array.from({ length: 10 }, () => docUri)
    await using fixture = await setupIris(ten, {
      photos: [
        { canonicalUri: photoUri, locations: ['JP'] },
        { canonicalUri: galleryUri, locations: ['US-WI'] },
      ],
    })
    using hydrate = vi.spyOn(
      fixture.hydrator,
      'hydrateEmbedExternalViewFromUris',
    )
    const { status, body } = await fixture.query(
      false,
      {},
      {
        'x-atproto-bsky-geo-country': 'US',
        'x-atproto-bsky-geo-region': 'US-WI',
      },
    )
    expect(status).toBe(200)
    // Worker location/topic selection never applies to Iris articles.
    expect(body.articles.items).toHaveLength(10)
    expect(hydrate.mock.calls[0][0]).toEqual([docUri, galleryUri])
    expect(body.photos.items).toHaveLength(1)
  })

  it('falls back to worker articles for an empty Iris list, but not a fully filtered one', async () => {
    await using fixture = await setupIris([], curated, '77')
    const { body } = await fixture.query()
    // Worker articles [missing, doc, doc]: the missing root is dropped.
    expect(body.articles.items.map(({ view }) => view.title)).toEqual([
      'Article',
      'Article',
    ])
    expect(body.articles.recIdStr).toBe('77')
    fixture.iris.response = {
      articles: articleUris(missingUri, pubUri),
      recIdStr: '78',
    }
    fixture.takenDown.add(docUri)
    expect((await fixture.query()).body.articles).toEqual({
      items: [],
      recIdStr: '78',
    })
  })

  it('skips incomplete, handle-based, and wrong-collection roots', async () => {
    await using fixture = await setupIris(
      [
        pubUri,
        `at://${author}`,
        `at://${author}/${site.standard.document.$type}`,
        `at://author.test/${site.standard.document.$type}/story`,
        galleryUri,
        docUri,
      ],
      {},
    )
    using hydrate = vi.spyOn(
      fixture.hydrator,
      'hydrateEmbedExternalViewFromUris',
    )
    const { status, body } = await fixture.query()
    expect(status).toBe(200)
    expect(hydrate).toHaveBeenCalledWith(
      [docUri],
      expect.objectContaining({ viewer: null }),
      { knownInteractors: true },
    )
    expect(body.articles.items).toHaveLength(1)
    expect(body.articles.recIdStr).toBe('rec-1')
  })

  test.each([
    {
      name: 'authenticated viewer, request language header',
      authenticated: true,
      params: {},
      headers: {
        'accept-language': 'fr',
        'x-atproto-bsky-topics': 'a,b;2026-09-03T17:00:00.000Z',
      },
      viewer: viewer as string | null,
      language: 'fr',
    },
    {
      name: 'anonymous viewer, params.langs overrides the header',
      authenticated: false,
      params: { langs: ['en', 'es'] },
      headers: {
        'accept-language': 'fr',
        'x-bsky-topics': 'legacy',
        'x-atproto-bsky-geo-country': 'US',
        'x-atproto-bsky-geo-region': 'WI',
      },
      viewer: null,
      language: 'en,es',
    },
    {
      name: 'anonymous viewer, default client language header',
      authenticated: false,
      params: {},
      headers: { 'x-atproto-device-id': 'dev', 'x-atproto-session-id': 's' },
      viewer: null,
      language: '*',
    },
  ])('routes headers and query correctly: $name', async (route) => {
    await using fixture = await setupIris([docUri])
    const response = await fixture.query(
      route.authenticated,
      route.params,
      route.headers,
    )
    expect(response.status).toBe(200)

    const [iris] = irisRequests(fixture)
    const irisUrl = new URL(iris.url)
    expect(irisUrl.origin + irisUrl.pathname).toBe(
      `https://iris.test/xrpc/${app.bsky.unspecced.getAtmosphereExploreArticleRecommendations.$lxm}`,
    )
    expect(Object.fromEntries(irisUrl.searchParams)).toEqual({
      limit: '10',
      ...(route.viewer ? { viewer: route.viewer } : {}),
    })
    // The Iris bearer authenticates anonymous and authenticated viewers alike.
    expect(iris.headers.get('authorization')).toBe('Bearer iris-key')
    expect(iris.headers.get('accept-language')).toBe(route.language)
    for (const [name, value] of Object.entries(route.headers)) {
      if (name === 'accept-language') continue
      const forwarded =
        name === 'x-bsky-topics'
          ? iris.headers.get('x-atproto-bsky-topics')
          : iris.headers.get(name)
      expect(forwarded).toBe(value)
    }

    // Geo and recommendation headers go only to Iris, never to the worker.
    const worker = fixture.fetchMock.mock.calls[0][0] as Request
    expect([...new URL(worker.url).searchParams]).toEqual([])
    expect(worker.headers.get('authorization')).toBeNull()
    expect(worker.headers.get('accept-language')).toBeNull()
    expect(
      [...worker.headers.keys()].filter((name) => name.startsWith('x-')),
    ).toEqual([])
  })

  it('does not forward the user Authorization header to Iris or the worker', async () => {
    await using fixture = await setupIris([docUri])
    await fixture.query(true)
    expect(irisRequests(fixture)[0].headers.get('authorization')).toBe(
      'Bearer iris-key',
    )
    expect(
      (fixture.fetchMock.mock.calls[0][0] as Request).headers.get(
        'authorization',
      ),
    ).toBeNull()
  })

  it('scopes the gate to the verified viewer and request attributes', async () => {
    await using fixture = await setupIris([docUri])
    const scope = fixture.setIrisGate()
    await fixture.query(true, {}, { 'x-atproto-device-id': 'dev' })
    expect(scope).toHaveBeenCalledOnce()
    expect(scope.mock.calls[0][0]).toMatchObject({
      did: viewer,
      deviceId: 'dev',
    })
  })

  it('starts the worker and Iris requests concurrently', async () => {
    await using fixture = await setupIris([docUri])
    const worker = deferred<Response>()
    const iris = deferred<Response>()
    fixture.fetchMock.mockImplementation(() => worker.promise)
    fixture.iris.respond = () => iris.promise
    const pending = fixture.query()

    // Both started before either is released.
    await vi.waitFor(() => {
      expect(fixture.fetchMock).toHaveBeenCalledTimes(1)
      expect(fixture.iris.fetchMock).toHaveBeenCalledTimes(1)
    })
    worker.resolve(Response.json(curated))
    iris.resolve(
      Response.json({ articles: articleUris(docUri), recIdStr: 'late' }),
    )
    const { status, body } = await pending
    expect(status).toBe(200)
    expect(body.articles.recIdStr).toBe('late')
    expect(fixture.fetchMock).toHaveBeenCalledOnce()
    expect(fixture.iris.fetchMock).toHaveBeenCalledOnce()
  })

  describe('existing article scenarios', () => {
    it('omits articles with unavailable publication dependencies', async () => {
      await using fixture = await setupIris([docUri])
      fixture.takenDown.add(pubUri)
      expect((await fixture.query()).body.articles).toEqual({
        items: [],
        recIdStr: 'rec-1',
      })
      fixture.takenDown.clear()
      fixture.records.set(
        docUri,
        site.standard.document.$build({
          title: 'Wrong site',
          site: atUri(author, site.standard.publication.$type, 'other'),
          publishedAt,
        }),
      )
      expect((await fixture.query()).body.articles.items).toEqual([])
    })

    test.each([
      { note: 'automatically discovered', publications: [] },
      { note: 'explicitly in another group', publications: [group(pubUri)] },
    ])(
      'renders an Iris document root with its publication $note',
      async ({ publications }) => {
        await using fixture = await setupIris([docUri], { publications })
        using dependencies = vi.spyOn(
          fixture.hydrator,
          'hydrateExternalViewDependencies',
        )
        const { status, body } = await fixture.query()

        expect(status).toBe(200)
        expect(
          dependencies.mock.calls.some(
            ([state]) => state.externalRecords?.get(pubUri)?.record,
          ),
        ).toBe(true)
        expect(body.articles.items).toHaveLength(1)
        expect(body.articles.items[0].view).toMatchObject({
          title: 'Article',
          uri: 'https://example.com/blog/story',
          likeCount: 7,
          publisher: { title: 'Publication', subscriptionCount: 4 },
        })
        expect(
          body.articles.items[0].view.associatedRefs?.map(({ uri }) => uri),
        ).toEqual([docUri, pubUri])
        expect(body.publications.items).toHaveLength(publications.length)
      },
    )

    it('uses viewer-specific profile state only on authenticated requests', async () => {
      await using fixture = await setupIris([docUri])
      using relationships = vi.spyOn(fixture.dataplane, 'getRelationships')
      const anonymous = await fixture.query()
      expect(
        anonymous.body.articles.items[0].view.associatedProfiles?.[0].viewer,
      ).toBeUndefined()
      expect(relationships).not.toHaveBeenCalled()
      const authenticated = await fixture.query(true)
      expect(
        authenticated.body.articles.items[0].view.associatedProfiles?.[0].viewer
          ?.following,
      ).toBe(atUri(viewer, app.bsky.graph.follow.$type, 'follow'))
      expect(relationships.mock.calls[0][0].actorDid).toBe(viewer)
    })

    test.each(['record', 'label', 'actor', 'block'] as const)(
      'omits moderated Iris articles: %s',
      async (kind) => {
        await using fixture = await setupIris([docUri], {}, 'moderated')
        if (kind === 'record') fixture.takenDown.add(docUri)
        if (kind === 'label')
          fixture.labels.push({
            src: labeler,
            uri: docUri,
            val: '!takedown',
            cts: publishedAt,
          })
        if (kind === 'actor') fixture.takenDownActors.add(author)
        if (kind === 'block') fixture.blockedActors.add(author)
        const { status, body } = await fixture.query(true)
        expect(status).toBe(200)
        expect(body.articles).toEqual({ items: [], recIdStr: 'moderated' })
      },
    )
  })
})

describe.each(['worker', 'iris'] as const)(
  'Atmosphere Explore failure handling (%s articles)',
  (arm) => {
    const iris = arm === 'iris'
    async function arrange(config: unknown = curated) {
      const fixture = await setup(config)
      if (iris) {
        fixture.setIrisGate()
        fixture.iris.response = { articles: articleUris(docUri), recIdStr: '1' }
      }
      return fixture
    }
    const upstreamCalls = (fixture: Fixture) =>
      fixture.fetchMock.mock.calls.length +
      fixture.iris.fetchMock.mock.calls.length

    it('requires the worker and starts no fetch without it', async () => {
      await using fixture = await arrange()
      fixture.cfg.atmosphereExploreTabService = undefined
      expect((await fixture.query()).status).toBe(501)
      expect(upstreamCalls(fixture)).toBe(0)
    })

    test.each([
      ['http', () => new Response('', { status: 503 }), 502],
      ['json', () => new Response('{'), 502],
      ['network', () => Promise.reject(new TypeError('down')), 502],
      [
        'timeout',
        () => Promise.reject(new DOMException('Timed out', 'TimeoutError')),
        504,
      ],
      [
        'oversized',
        () => new Response(JSON.stringify({ padding: 'x'.repeat(512 * 1024) })),
        502,
      ],
    ] as const)('fails on worker %s errors', async (_, respond, status) => {
      await using fixture = await arrange()
      fixture.fetchMock.mockImplementation(async () => respond())
      using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
      expect((await fixture.query()).status).toBe(status)
      expect(lookup).not.toHaveBeenCalled()
    })

    test.each([
      { apps: [{ url: 123 }] },
      { articles: 5, publications: 'x', photos: [1], livestreams: [null] },
      'not an object',
    ])('ignores malformed worker content: %j', async (config) => {
      await using fixture = await arrange()
      fixture.fetchMock.mockImplementation(async () => Response.json(config))
      expect((await fixture.query()).status).toBe(200)
    })
  },
)

describe('Atmosphere Explore Iris requirements and failures', () => {
  it('is unavailable without Iris when the gate is on, without fetching', async () => {
    await using fixture = await setupIris([docUri], curated)
    fixture.ctx.irisClient = undefined
    expect((await fixture.query()).status).toBe(501)
    expect(fixture.fetchMock).not.toHaveBeenCalled()
  })

  const malformedIrisBodies = [
    ['null body', null],
    ['array body', []],
    ['string body', 'text'],
    ['boolean body', true],
    ['number body', 7],
    ['empty object', {}],
    ['missing articles', { recIdStr: '1' }],
    ['null articles', { articles: null, recIdStr: '1' }],
    ['string articles', { articles: 'text', recIdStr: '1' }],
    ['object articles', { articles: {}, recIdStr: '1' }],
    ['missing rec ID', { articles: [] }],
    ['invalid rec ID', { articles: [{ uri: docUri }], recIdStr: 7 }],
    ['null article', { articles: [null], recIdStr: '1' }],
    ['missing article URI', { articles: [{}], recIdStr: '1' }],
    ['invalid article URI', { articles: [{ uri: 7 }], recIdStr: '1' }],
    ['malformed article URI', { articles: [{ uri: 'bad' }], recIdStr: '1' }],
    [
      'mixed valid and invalid articles',
      { articles: [{ uri: docUri }, null], recIdStr: '1' },
    ],
    [
      'invalid article beyond the output cap',
      {
        articles: [
          ...articleUris(...Array.from({ length: 10 }, () => docUri)),
          null,
        ],
        recIdStr: '1',
      },
    ],
  ] as const

  const irisFailures = [
    ['http', () => new Response('', { status: 503 })],
    ['network', () => Promise.reject(new TypeError('down'))],
    ['redirect', () => new Response('', { status: 302 })],
    ['invalid JSON', () => new Response('{')],
    [
      'timeout',
      () => Promise.reject(new DOMException('Timed out', 'TimeoutError')),
    ],
  ] as const

  test.each([
    ...irisFailures,
    ...malformedIrisBodies.map(
      ([name, payload]) =>
        [
          `malformed 200 response: ${name}`,
          () => Response.json(payload),
        ] as const,
    ),
  ])(
    'falls back to worker-curated articles, without a rec ID, on Iris %s',
    async (_, respond) => {
      await using fixture = await setupIris([docUri], curated)
      fixture.iris.respond = async () => respond()
      using hydrate = vi.spyOn(
        fixture.hydrator,
        'hydrateEmbedExternalViewFromUris',
      )
      using warn = vi.spyOn(httpLogger, 'warn')
      const { status, body } = await fixture.query()

      expect(status).toBe(200)
      // Worker articles [missing, doc, doc]: the missing root is dropped.
      expect(body.articles.items.map(({ view }) => view.title)).toEqual([
        'Article',
        'Article',
      ])
      expect(body.articles).not.toHaveProperty('recIdStr')
      expect(body.publications.items).toHaveLength(1)
      expect(body.photos.items).toHaveLength(1)
      expect(body.livestreams.items).toHaveLength(1)
      expect(body.apps).toEqual(curated.apps)
      expect(body.announcementBanner).toEqual(curatedBanner)
      // Worker-curated article roots are hydrated; Iris roots never are.
      expect(hydrate).toHaveBeenCalledWith(
        [missingUri, docUri, pubUri, galleryUri, liveUri],
        expect.objectContaining({ viewer: null }),
        { knownInteractors: true },
      )
      expect(fixture.fetchMock).toHaveBeenCalledOnce()
      expect(fixture.iris.fetchMock).toHaveBeenCalledOnce()
      expect(warn).toHaveBeenCalledOnce()
      expect(JSON.stringify(warn.mock.calls)).not.toContain('iris-key')
    },
  )

  it('falls back to worker articles when Iris fails while the worker is pending', async () => {
    await using fixture = await setupIris([docUri], curated)
    const worker = deferred<Response>()
    fixture.fetchMock.mockImplementation(() => worker.promise)
    fixture.iris.respond = async () => new Response('', { status: 503 })
    const pending = fixture.query()

    // Both started concurrently; Iris has failed before the worker completes.
    await vi.waitFor(() => {
      expect(fixture.fetchMock).toHaveBeenCalledTimes(1)
      expect(fixture.iris.fetchMock).toHaveBeenCalledTimes(1)
    })
    worker.resolve(Response.json(curated))
    const { status, body } = await pending
    expect(status).toBe(200)
    expect(body.articles.items).toHaveLength(2)
    expect(body.articles).not.toHaveProperty('recIdStr')
    expect(body.publications.items).toHaveLength(1)
    expect(fixture.fetchMock).toHaveBeenCalledOnce()
    expect(fixture.iris.fetchMock).toHaveBeenCalledOnce()
  })

  test.each([
    ['http', () => new Response('', { status: 503 }), 502],
    [
      'timeout',
      () => Promise.reject(new DOMException('Timed out', 'TimeoutError')),
      504,
    ],
  ] as const)(
    'still fails on worker %s errors when Iris also fails',
    async (_, respond, status) => {
      await using fixture = await setupIris([docUri], curated)
      fixture.fetchMock.mockImplementation(async () => respond())
      fixture.iris.respond = async () => new Response('', { status: 503 })
      expect((await fixture.query()).status).toBe(status)
    },
  )

  it('truncates 11 articles to the 10 requested', async () => {
    await using fixture = await setupIris(
      Array.from({ length: 11 }, () => docUri),
      curated,
      '1',
    )
    const { status, body } = await fixture.query()
    expect(status).toBe(200)
    expect(body.articles.items).toHaveLength(10)
  })

  it('skips invalid roots within the prefix without backfilling', async () => {
    await using fixture = await setupIris(
      [
        ...Array.from({ length: 3 }, () => pubUri),
        ...Array.from({ length: 8 }, () => docUri),
      ],
      curated,
      '1',
    )
    const { status, body } = await fixture.query()
    expect(status).toBe(200)
    // @NOTE The first 10 contain 3 wrong-collection roots and 7 valid articles.
    expect(body.articles.items).toHaveLength(7)
  })
})

function seedGallery(fixture: Fixture, rkey: string) {
  const uri = atUri(author, grainGallery.$type, rkey)
  const item = atUri(author, grainGalleryItem.$type, rkey)
  fixture.records.set(
    uri,
    grainGallery.$build({ title: rkey, createdAt: publishedAt }),
  )
  fixture.records.set(
    item,
    grainGalleryItem.$build({
      gallery: uri,
      item: photoUri,
      createdAt: publishedAt,
    }),
  )
  fixture.galleryItems.set(uri, [item])
  return uri
}

describe('Atmosphere Explore Iris galleries', () => {
  test.each([
    { articles: false, galleries: false },
    { articles: true, galleries: false },
    { articles: false, galleries: true },
    { articles: true, galleries: true },
  ])('selects independent sources: %j', async ({ articles, galleries }) => {
    await using fixture = await setup(curated)
    const uri = seedGallery(fixture, 'recommended')
    fixture.setIrisGate(articles)
    fixture.setGalleryIrisGate(galleries)
    fixture.iris.response = {
      articles: [{ uri: doc2Uri }],
      recIdStr: 'article-rec',
    }
    fixture.iris.galleryResponse = {
      galleries: [{ uri }],
      recIdStr: 'gallery-rec',
    }
    const { status, body } = await fixture.query(true)

    expect(status).toBe(200)
    expect(body.articles.items.map(({ view }) => view.title)).toEqual(
      articles ? ['Second article'] : ['Article', 'Article'],
    )
    expect(body.articles.recIdStr).toBe(articles ? 'article-rec' : undefined)
    expect(body.photos.items.map(({ view }) => view.title)).toEqual(
      galleries ? ['recommended'] : ['Gallery'],
    )
    expect(body.photos.recIdStr).toBe(galleries ? 'gallery-rec' : undefined)
    const gallery = body.photos.items[0].view
    expect(gallery.items[0]).toMatchObject({ alt: 'A photo' })
    expect(gallery.associatedRefs?.map(({ uri }) => uri)).toEqual([
      galleries ? uri : galleryUri,
      galleries
        ? atUri(author, grainGalleryItem.$type, 'recommended')
        : itemUri,
      photoUri,
    ])
  })

  it('ignores worker selection and hydrates only the Iris gallery roots', async () => {
    await using fixture = await setup({
      photos: [{ canonicalUri: galleryUri, locations: ['JP'] }],
    })
    fixture.setGalleryIrisGate()
    const uri = seedGallery(fixture, 'recommended')
    fixture.iris.galleryResponse = {
      galleries: [{ uri }],
      recIdStr: 'gallery-rec',
    }
    using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
    const { status, body } = await fixture.query(
      false,
      {},
      {
        'x-atproto-bsky-geo-country': 'US',
        'x-atproto-bsky-topics': 'unrelated',
      },
    )

    expect(status).toBe(200)
    expect(body.photos.items.map(({ view }) => view.title)).toEqual([
      'recommended',
    ])
    expect(lookup.mock.calls.flatMap(([params]) => params.uris)).not.toContain(
      galleryUri,
    )
  })

  test.each([
    {
      name: 'empty list',
      response: { galleries: [], recIdStr: 'empty-rec' },
      recIdStr: 'empty-rec',
    },
    {
      name: 'missing list',
      response: { recIdStr: 'invalid' },
      recIdStr: undefined,
    },
    {
      name: 'missing rec ID',
      response: { galleries: [] },
      recIdStr: undefined,
    },
    {
      name: 'invalid gallery',
      response: { galleries: [{ uri: 7 }], recIdStr: 'invalid' },
      recIdStr: undefined,
    },
  ])(
    'falls back to curated photos on $name',
    async ({ response, recIdStr }) => {
      await using fixture = await setup(curated)
      fixture.setGalleryIrisGate()
      fixture.iris.galleryResponse = response
      const { status, body } = await fixture.query()
      expect(status).toBe(200)
      expect(body.photos.items.map(({ view }) => view.title)).toEqual([
        'Gallery',
      ])
      expect(body.photos.recIdStr).toBe(recIdStr)
    },
  )

  test.each(['articles', 'galleries'] as const)(
    'keeps the other Iris source when %s fails',
    async (failed) => {
      await using fixture = await setup(curated)
      fixture.setIrisGate()
      fixture.setGalleryIrisGate()
      const uri = seedGallery(fixture, 'recommended')
      fixture.iris.respond = async (request) => {
        const isArticle = new URL(request.url).pathname.endsWith(
          'ArticleRecommendations',
        )
        if (isArticle === (failed === 'articles'))
          return new Response('', { status: 503 })
        return Response.json(
          isArticle
            ? { articles: [{ uri: doc2Uri }], recIdStr: 'article-rec' }
            : { galleries: [{ uri }], recIdStr: 'gallery-rec' },
        )
      }
      const { status, body } = await fixture.query()
      expect(status).toBe(200)
      expect(body.articles.items.map(({ view }) => view.title)).toEqual(
        failed === 'articles' ? ['Article', 'Article'] : ['Second article'],
      )
      expect(body.articles.recIdStr).toBe(
        failed === 'articles' ? undefined : 'article-rec',
      )
      expect(body.photos.items.map(({ view }) => view.title)).toEqual(
        failed === 'galleries' ? ['Gallery'] : ['recommended'],
      )
      expect(body.photos.recIdStr).toBe(
        failed === 'galleries' ? undefined : 'gallery-rec',
      )
    },
  )

  it('caps and filters Iris roots before shuffling without backfill', async () => {
    await using fixture = await setup(curated)
    fixture.setGalleryIrisGate()
    const uris = Array.from({ length: 10 }, (_, i) =>
      seedGallery(fixture, `iris-${i}`),
    )
    fixture.iris.galleryResponse = {
      galleries: [docUri, ...uris].map((uri) => ({ uri })),
      recIdStr: 'capped',
    }
    vi.mocked(Math.random).mockReturnValue(0)
    const { status, body } = await fixture.query()
    expect(status).toBe(200)
    expect(body.photos.items.map(({ view }) => view.title)).toEqual([
      ...Array.from({ length: 8 }, (_, i) => `iris-${i + 1}`),
      'iris-0',
    ])
    expect(body.photos.recIdStr).toBe('capped')
  })

  test.each([
    'roots',
    'missing',
    'empty',
    'record',
    'photo',
    'actor',
    'block',
  ] as const)(
    'does not fall back after filtering a nonempty Iris list: %s',
    async (kind) => {
      await using fixture = await setup(curated)
      fixture.setGalleryIrisGate()
      const uri = seedGallery(fixture, 'recommended')
      fixture.iris.galleryResponse = {
        galleries: (kind === 'roots'
          ? [
              docUri,
              `at://${author}`,
              `at://${author}/${grainGallery.$type}`,
              `at://author.test/${grainGallery.$type}/gallery`,
            ]
          : [uri]
        ).map((uri) => ({ uri })),
        recIdStr: 'filtered',
      }
      if (kind === 'missing') fixture.records.delete(uri)
      if (kind === 'empty') fixture.galleryItems.set(uri, [])
      if (kind === 'record') fixture.takenDown.add(uri)
      if (kind === 'photo') fixture.takenDown.add(photoUri)
      if (kind === 'actor') fixture.takenDownActors.add(author)
      if (kind === 'block') fixture.blockedActors.add(author)
      const { status, body } = await fixture.query(true)
      expect(status).toBe(200)
      expect(body.photos).toEqual({ items: [], recIdStr: 'filtered' })
    },
  )

  it('requires an Iris client when only the gallery gate is enabled', async () => {
    await using fixture = await setup(curated)
    fixture.setGalleryIrisGate()
    fixture.ctx.irisClient = undefined
    expect((await fixture.query()).status).toBe(501)
    expect(fixture.fetchMock).not.toHaveBeenCalled()
  })
})

describe('Atmosphere recommended activity', () => {
  test.each([
    { kind: 'article', authenticated: false },
    { kind: 'article', authenticated: true },
    { kind: 'gallery', authenticated: false },
    { kind: 'gallery', authenticated: true },
  ] as const)(
    'selects $kind upstream before limit and preserves order (authenticated: $authenticated)',
    async ({ kind, authenticated }) => {
      await using f = await setup(curated)
      const secondGallery = seedGallery(f, 'second-gallery')
      const thirdGallery = seedGallery(f, 'third-gallery')
      f.iris.activityResponse = {
        items: [{ uri: kind === 'article' ? galleryUri : docUri }],
        recIdStr: 'wrong-source',
      }
      f.iris.response = {
        articles: [doc2Uri, docUri, missingUri].map((uri) => ({ uri })),
        recIdStr: 'article-selection',
      }
      f.iris.galleryResponse = {
        galleries: [secondGallery, galleryUri, thirdGallery].map((uri) => ({
          uri,
        })),
        recIdStr: 'gallery-selection',
      }
      vi.mocked(Math.random).mockReturnValue(0)
      const { status, body } = await f.queryRecommendedActivity(authenticated, {
        kind,
        limit: 2,
      })
      expect(status).toBe(200)
      expect(body.recIdStr).toBe(`${kind}-selection`)
      expect(body.items).toMatchObject(
        (kind === 'article'
          ? ['Second article', 'Article']
          : ['second-gallery', 'Gallery']
        ).map((title) => ({ view: { title } })),
      )
      expect(body.items.map(({ view }) => view.$type)).toEqual([
        kind === 'article'
          ? app.bsky.embed.external.viewArticle.$type
          : app.bsky.embed.external.viewGallery.$type,
        kind === 'article'
          ? app.bsky.embed.external.viewArticle.$type
          : app.bsky.embed.external.viewGallery.$type,
      ])
      const [input, init] = f.iris.fetchMock.mock.calls[0]
      const url = new URL(new Request(input, init).url)
      expect(url.pathname).toBe(
        `/xrpc/${
          kind === 'article'
            ? app.bsky.unspecced.getAtmosphereExploreArticleRecommendations.$lxm
            : app.bsky.unspecced.getAtmosphereExploreGalleryRecommendations.$lxm
        }`,
      )
      expect(url.searchParams.get('limit')).toBe('2')
      expect(url.searchParams.get('viewer')).toBe(authenticated ? viewer : null)
      expect(f.iris.fetchMock).toHaveBeenCalledOnce()
      expect(f.fetchMock).not.toHaveBeenCalled()
    },
  )

  it('returns a gallery containing multiple images, not individual photos', async () => {
    await using f = await setup()
    const secondPhoto = atUri(author, grainPhoto.$type, 'second-photo')
    const secondItem = atUri(author, grainGalleryItem.$type, 'second-item')
    f.records.set(secondPhoto, {
      ...f.records.get(photoUri)!,
      alt: 'Second photo',
    })
    f.records.set(
      secondItem,
      grainGalleryItem.$build({
        gallery: galleryUri,
        item: secondPhoto,
        position: 1,
        createdAt: publishedAt,
      }),
    )
    f.galleryItems.set(galleryUri, [itemUri, secondItem])
    f.iris.galleryResponse = {
      galleries: [{ uri: galleryUri }],
      recIdStr: 'multi-image',
    }
    const { status, body } = await f.queryRecommendedActivity(false, {
      kind: 'gallery',
      limit: 1,
    })
    expect(status).toBe(200)
    expect(body.items).toHaveLength(1)
    const view = body.items[0].view
    assert(app.bsky.embed.external.viewGallery.$isTypeOf(view))
    expect(
      view.items.map((image) => {
        assert(app.bsky.embed.external.viewGalleryImage.$isTypeOf(image))
        return image.alt
      }),
    ).toEqual(['A photo', 'Second photo'])
    expect(body.recIdStr).toBe('multi-image')
  })

  test.each(['article', 'gallery'] as const)(
    'omits unavailable, malformed, duplicate, and wrong-kind %s candidates',
    async (kind) => {
      const missingGallery = atUri(author, grainGallery.$type, 'missing')
      await using f = await setup(curated)
      f.iris.response = {
        articles: [
          galleryUri,
          pubUri,
          photoUri,
          missingUri,
          doc2Uri,
          docUri,
          docUri,
        ].map((uri) => ({ uri })),
        recIdStr: 'article-filtered',
      }
      f.records.set(doc2Uri, {
        $type: site.standard.document.$type,
        title: 'Malformed',
      })
      const emptyGallery = seedGallery(f, 'empty')
      f.galleryItems.set(emptyGallery, [])
      f.iris.galleryResponse = {
        galleries: [
          docUri,
          pubUri,
          photoUri,
          missingGallery,
          emptyGallery,
          galleryUri,
          galleryUri,
        ].map((uri) => ({ uri })),
        recIdStr: 'gallery-filtered',
      }
      const { status, body } = await f.queryRecommendedActivity(true, { kind })
      expect(status).toBe(200)
      expect(body.items).toHaveLength(1)
      expect(body.items[0].view.$type).toBe(
        kind === 'article'
          ? app.bsky.embed.external.viewArticle.$type
          : app.bsky.embed.external.viewGallery.$type,
      )
      expect(body.recIdStr).toBe(`${kind}-filtered`)
    },
  )

  test.each([
    'publication',
    'photo',
    'photos',
    'app',
    'apps',
    'video',
    'Article',
    ' ',
  ])('rejects unsupported kind=%s through request validation', async (kind) => {
    await using f = await setup(curated)
    const { status, body } = await f.queryRecommendedActivity(false, {
      // @ts-expect-error deliberately unsupported kind
      kind,
    })
    expect(status).toBe(400)
    expect(body).toMatchObject({ error: 'InvalidRequest' })
    expect(f.iris.fetchMock).not.toHaveBeenCalled()
    expect(f.fetchMock).not.toHaveBeenCalled()
  })

  it('treats an empty optional kind as omitted under normal XRPC parsing', async () => {
    await using f = await setup(curated)
    f.iris.activityResponse = {
      items: [galleryUri, docUri].map((uri) => ({ uri })),
      recIdStr: 'mixed-empty-kind',
    }
    const { status, body } = await f.queryRecommendedActivity(false, {
      // @ts-expect-error empty optional parameters are discarded by XRPC parsing
      kind: '',
    })
    expect(status).toBe(200)
    expect(body.recIdStr).toBe('mixed-empty-kind')
    expect(body.items).toMatchObject([
      { view: { title: 'Gallery' } },
      { view: { title: 'Article' } },
    ])
    expect(f.fetchMock).not.toHaveBeenCalled()
  })

  it('populates article subscriptions alongside article and gallery likes without preview hydration', async () => {
    await using fixture = await setup()
    fixture.iris.activityResponse = {
      items: [docUri, galleryUri, doc2Uri].map((uri) => ({ uri })),
      recIdStr: 'viewer-states',
    }
    const subscription = atUri(
      viewer,
      site.standard.graph.subscription.$type,
      'sub',
    )
    const recommend = atUri(
      viewer,
      site.standard.graph.recommend.$type,
      'recommend',
    )
    const favorite = atUri(viewer, social.grain.favorite.$type, 'favorite')
    fixture.viewerActions.set(pubUri, subscription)
    fixture.viewerActions.set(docUri, recommend)
    fixture.viewerActions.set(galleryUri, favorite)
    using byActor = vi.spyOn(fixture.dataplane, 'getAtmosphereBacklinksByActor')
    using previews = vi.spyOn(fixture.dataplane, 'getAtmosphereBacklinks')
    const anonymous = await fixture.queryRecommendedActivity()
    expect(anonymous.status).toBe(200)
    expect(
      anonymous.body.items.map(({ view }) => {
        assert(
          app.bsky.embed.external.viewArticle.$isTypeOf(view) ||
            app.bsky.embed.external.viewGallery.$isTypeOf(view),
        )
        return view.viewer
      }),
    ).toEqual([undefined, undefined, undefined])
    const anonymousArticle = anonymous.body.items[0].view
    assert(app.bsky.embed.external.viewArticle.$isTypeOf(anonymousArticle))
    expect(anonymousArticle.publisher?.viewer).toBeUndefined()
    expect(byActor).not.toHaveBeenCalled()

    const subscribed = await fixture.queryRecommendedActivity(true)
    expect(subscribed.status).toBe(200)
    expect(subscribed.body.items).toMatchObject([
      {
        view: {
          viewer: { like: recommend },
          publisher: { viewer: { subscription } },
        },
      },
      { view: { viewer: { like: favorite } } },
      { view: { viewer: {}, publisher: { viewer: { subscription } } } },
    ])
    expect(
      byActor.mock.calls.filter(
        ([req]) => req.collection === site.standard.graph.subscription.$type,
      ),
    ).toHaveLength(1)
    expect(
      previews.mock.calls.every(
        ([req]) => req.collection === grainGalleryItem.$type,
      ),
    ).toBe(true)

    fixture.viewerActions.clear()
    const unsubscribed = await fixture.queryRecommendedActivity(true)
    expect(unsubscribed.status).toBe(200)
    expect(unsubscribed.body.items).toMatchObject([
      { view: { viewer: {}, publisher: { viewer: {} } } },
      { view: { viewer: {} } },
      { view: { viewer: {}, publisher: { viewer: {} } } },
    ])
  })

  test.each([false, true])(
    'preserves mixed recommendation order (authenticated: %s)',
    async (authenticated) => {
      await using f = await setup()
      f.iris.activityResponse = {
        items: [doc2Uri, galleryUri, docUri].map((uri) => ({ uri })),
        recIdStr: 'mixed-rec',
      }
      using hydrate = vi.spyOn(f.hydrator, 'hydrateEmbedExternalViewFromUris')
      const { status, headers, body } = await f.queryRecommendedActivity(
        authenticated,
        { limit: 3 },
      )
      expect(status).toBe(200)
      expect(body.recIdStr).toBe('mixed-rec')
      expect(body.items).toMatchObject([
        { view: { title: 'Second article' } },
        { view: { title: 'Gallery' } },
        { view: { title: 'Article' } },
      ])
      expect(body.items.map(({ view }) => view.$type)).toEqual([
        app.bsky.embed.external.viewArticle.$type,
        app.bsky.embed.external.viewGallery.$type,
        app.bsky.embed.external.viewArticle.$type,
      ])
      expect(headers.get('atproto-content-labelers')).toBe(`${labeler};redact`)
      expect(hydrate).toHaveBeenCalledWith(
        [doc2Uri, galleryUri, docUri],
        expect.objectContaining({
          viewer: authenticated ? viewer : null,
          xrpcEndpoint:
            app.bsky.unspecced.getAtmosphereRecommendedActivity.$lxm,
        }),
        { hydration: 'basic', knownInteractors: true },
      )
      const [input, init] = f.iris.fetchMock.mock.calls[0]
      const request = new Request(input, init)
      expect(new URL(request.url).pathname).toBe(
        `/xrpc/${app.bsky.unspecced.getAtmosphereActivityRecommendations.$lxm}`,
      )
      expect(new URL(request.url).searchParams.get('viewer')).toBe(
        authenticated ? viewer : null,
      )
      expect(new URL(request.url).searchParams.get('limit')).toBe('3')
      expect(f.fetchMock).not.toHaveBeenCalled()
    },
  )

  test.each(
    ([undefined, 'article', 'gallery'] as const).flatMap((kind) => [
      { kind, langs: [] },
      { kind, langs: ['fr', 'de'] },
    ]),
  )(
    'forwards request-scoped recommendation context (kind: $kind, langs: $langs)',
    async ({ kind, langs }) => {
      await using f = await setup()
      const iris = f.ctx.irisClient!
      using call = vi.spyOn(iris, 'call')
      const { status } = await f.queryRecommendedActivity(
        true,
        { kind, langs },
        {
          'accept-language': 'en-US',
          'x-atproto-bsky-topics': 'art,photography',
          'x-atproto-device-id': 'device-123',
          'x-atproto-session-id': 'session-456',
        },
      )
      expect(status).toBe(200)
      expect(call).toHaveBeenCalledWith(
        kind === 'article'
          ? app.bsky.unspecced.getAtmosphereExploreArticleRecommendations
          : kind === 'gallery'
            ? app.bsky.unspecced.getAtmosphereExploreGalleryRecommendations
            : app.bsky.unspecced.getAtmosphereActivityRecommendations,
        { viewer, limit: 25 },
        {
          headers: {
            'accept-language': langs.length ? langs.join(',') : 'en-US',
            'x-atproto-bsky-topics': 'art,photography',
            'x-atproto-device-id': 'device-123',
            'x-atproto-session-id': 'session-456',
          },
          signal: expect.any(AbortSignal),
          validateResponse: true,
        },
      )
      const [input, init] = f.iris.fetchMock.mock.calls[0]
      expect(new Request(input, init).headers.get('authorization')).toBe(
        'Bearer iris-key',
      )
    },
  )

  test.each(
    ([undefined, 'article', 'gallery'] as const).flatMap((kind) => [
      { kind, authenticated: false },
      { kind, authenticated: true },
    ]),
  )(
    'checks the screen gate before fetching (kind: $kind, authenticated: $authenticated)',
    async ({ kind, authenticated }) => {
      await using f = await setup(curated, false)
      expect(
        (await f.queryRecommendedActivity(authenticated, { kind })).status,
      ).toBe(403)
      expect(f.iris.fetchMock).not.toHaveBeenCalled()
      expect(f.fetchMock).not.toHaveBeenCalled()
    },
  )

  test.each([undefined, 'article', 'gallery'] as const)(
    'returns 501 when Iris is unavailable for kind=%s',
    async (kind) => {
      await using f = await setup()
      f.ctx.irisClient = undefined
      expect((await f.queryRecommendedActivity(false, { kind })).status).toBe(
        501,
      )
      expect(f.fetchMock).not.toHaveBeenCalled()
    },
  )

  it('filters unsupported roots, deduplicates and omits unavailable views', async () => {
    await using f = await setup(curated)
    f.records.set(doc2Uri, {
      $type: site.standard.document.$type,
      title: 'Invalid article without a site or date',
    })
    f.galleryItems.set(galleryUri, [])
    const unsupported = atUri(author, app.bsky.feed.post.$type, 'unsupported')
    f.iris.activityResponse = {
      items: [
        unsupported,
        pubUri,
        photoUri,
        liveUri,
        `at://author.test/${site.standard.document.$type}/story`,
        `at://${author}/${site.standard.document.$type}`,
        `${docUri}?query=1`,
        missingUri,
        galleryUri,
        doc2Uri,
        docUri,
        docUri,
      ].map((uri) => ({ uri })),
      recIdStr: 'filtered-rec',
    }
    using hydrate = vi.spyOn(f.hydrator, 'hydrateEmbedExternalViewFromUris')
    const { status, body } = await f.queryRecommendedActivity()
    expect(status).toBe(200)
    expect(body.items).toMatchObject([{ view: { title: 'Article' } }])
    expect(body.recIdStr).toBe('filtered-rec')
    expect(hydrate.mock.calls[0][0]).toEqual([
      missingUri,
      galleryUri,
      doc2Uri,
      docUri,
    ])
    expect(f.fetchMock).not.toHaveBeenCalled()
  })

  test.each(
    ([undefined, 'article', 'gallery'] as const).flatMap((kind) =>
      ['takedown', 'actor', 'block'].map((unavailable) => ({
        kind,
        unavailable,
      })),
    ),
  )(
    'does not expose moderated recommendations (kind: $kind, unavailable: $unavailable)',
    async ({ kind, unavailable }) => {
      await using f = await setup(curated)
      f.iris.activityResponse = {
        items: [docUri, galleryUri].map((uri) => ({ uri })),
        recIdStr: 'hidden-rec',
      }
      f.iris.response = { articles: [{ uri: docUri }], recIdStr: 'hidden-rec' }
      f.iris.galleryResponse = {
        galleries: [{ uri: galleryUri }],
        recIdStr: 'hidden-rec',
      }
      if (unavailable === 'takedown') {
        f.takenDown.add(docUri)
        f.takenDown.add(galleryUri)
      }
      if (unavailable === 'actor') f.takenDownActors.add(author)
      if (unavailable === 'block') f.blockedActors.add(author)
      const { status, body } = await f.queryRecommendedActivity(true, { kind })
      expect(status).toBe(200)
      expect(body).toEqual({ items: [], recIdStr: 'hidden-rec' })
    },
  )

  it('caps upstream results at the requested limit', async () => {
    await using f = await setup()
    f.iris.activityResponse = {
      items: [galleryUri, docUri].map((uri) => ({ uri })),
      recIdStr: 'capped',
    }
    const { status, body } = await f.queryRecommendedActivity(false, {
      limit: 1,
    })
    expect(status).toBe(200)
    expect(body.items).toMatchObject([{ view: { title: 'Gallery' } }])
  })

  test.each([undefined, 'article', 'gallery'] as const)(
    'does not backfill a capped unsupported candidate for kind=%s',
    async (kind) => {
      await using f = await setup(curated)
      const items = [
        { uri: kind === 'article' ? galleryUri : pubUri },
        { uri: kind === 'gallery' ? galleryUri : docUri },
      ]
      f.iris.activityResponse = { items, recIdStr: 'capped' }
      f.iris.response = { articles: items, recIdStr: 'capped' }
      f.iris.galleryResponse = { galleries: items, recIdStr: 'capped' }
      const { status, body } = await f.queryRecommendedActivity(false, {
        kind,
        limit: 1,
      })
      expect(status).toBe(200)
      expect(body).toEqual({ items: [], recIdStr: 'capped' })
      expect(f.fetchMock).not.toHaveBeenCalled()
    },
  )

  test.each(['article', 'gallery'] as const)(
    'preserves the recommendation ID without curated fallback for an empty %s selection',
    async (kind) => {
      await using f = await setup(curated)
      const { status, body } = await f.queryRecommendedActivity(false, { kind })
      expect(status).toBe(200)
      expect(body).toEqual({
        items: [],
        recIdStr: kind === 'article' ? '123' : 'gallery-123',
      })
      expect(f.fetchMock).not.toHaveBeenCalled()
    },
  )

  it('passes feedContext through from Iris and preserves the first duplicate', async () => {
    await using f = await setup()
    f.iris.activityResponse = {
      items: [
        { uri: galleryUri, feedContext: 'atmosphere_friends' },
        { uri: docUri },
        { uri: galleryUri, feedContext: 'later-gallery-context' },
        { uri: docUri, feedContext: 'later-article-context' },
      ],
      recIdStr: 'context',
    }
    const { status, body } = await f.queryRecommendedActivity()
    expect(status).toBe(200)
    expect(body.items).toMatchObject([
      { view: { title: 'Gallery' }, feedContext: 'atmosphere_friends' },
      { view: { title: 'Article' } },
    ])
    expect(body.items[1]).not.toHaveProperty('feedContext')
  })

  test.each(
    ([undefined, 'article', 'gallery'] as const).flatMap((kind) =>
      [0, 101].map((limit) => ({ kind, limit })),
    ),
  )('rejects invalid limit=$limit for kind=$kind', async ({ kind, limit }) => {
    await using f = await setup()
    expect(
      (await f.queryRecommendedActivity(false, { kind, limit })).status,
    ).toBe(400)
    expect(f.iris.fetchMock).not.toHaveBeenCalled()
    expect(f.fetchMock).not.toHaveBeenCalled()
  })

  test.each(
    ([undefined, 'article', 'gallery'] as const).flatMap((kind) =>
      ['missing-id', 'invalid-uri'].map((invalid) => ({ kind, invalid })),
    ),
  )(
    'validates Iris responses even outside debug mode (kind: $kind, invalid: $invalid)',
    async ({ kind, invalid }) => {
      await using f = await setup()
      const field =
        kind === 'article'
          ? 'articles'
          : kind === 'gallery'
            ? 'galleries'
            : 'items'
      const response =
        invalid === 'missing-id'
          ? { [field]: [] }
          : { [field]: [{ uri: 'not-an-at-uri' }], recIdStr: 'invalid' }
      f.iris.activityResponse = response
      f.iris.response = response
      f.iris.galleryResponse = response
      using hydrate = vi.spyOn(f.hydrator, 'hydrateEmbedExternalViewFromUris')
      expect((await f.queryRecommendedActivity(false, { kind })).status).toBe(
        502,
      )
      expect(hydrate).not.toHaveBeenCalled()
      expect(f.fetchMock).not.toHaveBeenCalled()
    },
  )

  it('returns only external views without hydrating associated posts', async () => {
    await using f = await setup()
    const postUri = atUri(author, app.bsky.feed.post.$type, 'announcement')
    f.records.get(docUri)!.bskyPostRef = { uri: postUri, cid }
    using posts = vi.spyOn(f.hydrator, 'hydratePosts')
    f.iris.activityResponse = {
      items: [{ uri: docUri }],
      recIdStr: 'article',
    }
    const { status, body } = await f.queryRecommendedActivity(true)
    expect(status).toBe(200)
    expect(body.items).toEqual([
      { view: expect.objectContaining({ title: 'Article' }) },
    ])
    expect(posts).not.toHaveBeenCalled()
  })
})
