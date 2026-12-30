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
import registerRecommendations from '../src/api/app/bsky/unspecced/getAtmosphereRecommendations.js'
import registerRecommendedActivity from '../src/api/app/bsky/unspecced/getAtmosphereRecommendedActivity.js'
import type { AppContext } from '../src/context.js'
import { Gate } from '../src/feature-gates/gates.js'
import { FeatureGatesClient } from '../src/feature-gates/index.js'
import { Hydrator } from '../src/hydration/hydrator.js'
import { ImageUriBuilder } from '../src/image/uri.js'
import { app, type com, place, site, social } from '../src/lexicons/index.js'
import { Service } from '../src/proto/bsky_connect.js'
import { RecordLookupStatus } from '../src/proto/bsky_pb.js'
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
    key: 'publications',
    baseUri: pubUri,
    uriFor: (name: string) =>
      atUri(author, site.standard.publication.$type, name),
  },
] as const
type ListKey = (typeof lists)[number]['key']
const unscheduledLists = lists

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
  const mutedActors = new Set<string>()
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
            muted: mutedActors.has(did),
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
    response: { articles: [], recIdStr: 'articles-123' } as unknown,
    galleryResponse: { galleries: [], recIdStr: 'galleries-123' } as unknown,
    publicationResponse: {
      publications: [],
      recIdStr: 'publications-123',
    } as unknown,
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
          : pathname ===
              `/xrpc/${app.bsky.unspecced.getAtmosphereExplorePublicationRecommendations.$lxm}`
            ? iris.publicationResponse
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
  // Sends its requests through the spy, which stands for the network, as a
  // Request (as the SSRF-protected fetch does)
  const federatedFetch: typeof globalThis.fetch = (input, init) =>
    globalThis.fetch(new Request(input, init))
  Object.assign(ctx, { federatedFetch })
  register(xrpc, ctx)
  registerApps(xrpc, ctx)
  registerRecommendedActivity(xrpc, ctx)
  registerRecommendations(xrpc, ctx)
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
  await using stack = new AsyncDisposableStack()
  const server = stack.use(createHttpServer(xrpc.router))
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const address = server.address()
  if (!address || typeof address === 'string')
    throw new Error('Missing listen address')
  const resources = stack.move()
  return {
    records,
    galleryItems,
    viewerActions,
    takenDown,
    takenDownActors,
    actors,
    blockedActors,
    mutedActors,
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
        headers: response.headers,
        body: body as app.bsky.unspecced.getAtmosphereExploreTab.$OutputBody,
      }
    },
    // Omit `kind` for the mixed Activity endpoint; otherwise query the
    // dedicated per-kind endpoint.
    queryRecommendations: async (
      authenticated = false,
      {
        kind,
        ...params
      }: Partial<
        app.bsky.unspecced.getAtmosphereRecommendedActivity.$Params & {
          kind: app.bsky.unspecced.getAtmosphereRecommendations.$Params['kind']
        }
      > = {},
      headers: Record<string, string> = {},
    ) => {
      const url = new URL(
        `http://127.0.0.1:${address.port}/xrpc/${
          kind === undefined
            ? app.bsky.unspecced.getAtmosphereRecommendedActivity.$lxm
            : app.bsky.unspecced.getAtmosphereRecommendations.$lxm
        }`,
      )
      if (params.limit !== undefined)
        url.searchParams.set('limit', String(params.limit))
      if (kind !== undefined) url.searchParams.set('kind', kind)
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
        body: (await response.json()) as app.bsky.unspecced.getAtmosphereRecommendations.$OutputBody,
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
        headers: response.headers,
        body: (await response.json()) as app.bsky.unspecced.getAtmosphereApps.$OutputBody,
      }
    },
    async [Symbol.asyncDispose]() {
      gateScope.mockRestore()
      fetchMock.mockRestore()
      await resources.disposeAsync()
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
      using hydrate = vi.spyOn(fixture.hydrator, 'createContext')
      expect(await fixture.query(authenticated)).toEqual({
        status: 403,
        headers: expect.any(Headers),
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
  test.each([false, true])(
    'only fetches and hydrates publications and featured apps (authenticated: %s)',
    async (authenticated) => {
      await using f = await setup({
        ...curated,
        publications: [group(pubUri), group(docUri), group(galleryUri)],
        apps: [{ ...curated.apps[0], did: author }],
      })
      f.ctx.irisClient = undefined
      using external = vi.spyOn(f.hydrator, 'hydrateEmbedExternalViewFromUris')
      using records = vi.spyOn(f.dataplane, 'getRecordsByURI')
      using profiles = vi.spyOn(f.hydrator, 'hydrateProfilesDetailed')
      using posts = vi.spyOn(f.hydrator, 'hydratePosts')
      const { status, body } = await f.query(authenticated)
      expect(status).toBe(200)
      expect(body.articles).toEqual({ items: [] })
      expect(body.photos).toEqual({ items: [] })
      expect(body.livestreams).toEqual({ items: [] })
      expect(body).not.toHaveProperty('announcementBanner')
      expect(body.publications.items).toMatchObject([
        { featured: false, view: { title: 'Publication' } },
      ])
      expect(body.apps[0].profile?.did).toBe(author)
      expect(external.mock.calls[0][0]).toEqual([pubUri])
      expect(records.mock.calls.flatMap(([req]) => req.uris)).toEqual([pubUri])
      expect(profiles).toHaveBeenCalledOnce()
      expect(profiles.mock.calls[0][0]).toEqual([author])
      expect(posts).not.toHaveBeenCalled()
      expect(f.iris.fetchMock).not.toHaveBeenCalled()
      expect(f.fetchMock).toHaveBeenCalledOnce()
    },
  )

  it('filters muted publications without filtering app cards or anonymous requests', async () => {
    const other = 'did:plc:other'
    const otherPub = atUri(other, site.standard.publication.$type, 'other')
    await using f = await setup({
      publications: [group(pubUri), group(otherPub)],
      apps: [{ id: 'muted-app', did: author }],
    })
    f.records.set(otherPub, {
      ...f.records.get(pubUri)!,
      name: 'Other publication',
    })
    f.mutedActors.add(author)
    const anonymous = await f.query()
    expect(anonymous.status).toBe(200)
    expect(anonymous.body.publications.items).toHaveLength(2)
    const { status, body } = await f.query(true)
    expect(status).toBe(200)
    expect(body.publications.items.map(({ view }) => view.title)).toEqual([
      'Other publication',
    ])
    expect(body.apps).toMatchObject([
      { id: 'muted-app', profile: { did: author } },
    ])
  })

  it('populates publication subscriptions only for authenticated viewers', async () => {
    await using f = await setup(curated)
    const subscription = atUri(
      viewer,
      site.standard.graph.subscription.$type,
      'sub',
    )
    f.viewerActions.set(pubUri, subscription)
    const anonymous = await f.query()
    expect(anonymous.status).toBe(200)
    expect(anonymous.body.publications.items[0].view.viewer).toBeUndefined()
    const authenticated = await f.query(true)
    expect(authenticated.status).toBe(200)
    expect(authenticated.body.publications.items[0].view.viewer).toEqual({
      subscription,
    })
  })

  test.each(['record', 'label', 'actor', 'block'] as const)(
    'omits moderated publications: %s',
    async (kind) => {
      await using f = await setup(curated)
      if (kind === 'record') f.takenDown.add(pubUri)
      if (kind === 'label')
        f.labels.push({
          src: labeler,
          uri: pubUri,
          val: '!takedown',
          cts: publishedAt,
        })
      if (kind === 'actor') f.takenDownActors.add(author)
      if (kind === 'block') f.blockedActors.add(author)
      const { status, body } = await f.query(true)
      expect(status).toBe(200)
      expect(body.publications.items).toEqual([])
    },
  )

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
          expect(hydrate.mock.calls[0][0]).toEqual(
            canonicalUri === wrongModality[key] ? [] : [canonicalUri],
          )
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

  describe('apps endpoint', () => {
    // Titles run against worker order: alphabetical order is reversed.
    const apps = Array.from({ length: 12 }, (_, i) => ({
      id: `${i}`,
      title: i % 2 ? `app ${11 - i}` : `App ${11 - i}`,
      category: i < 10 ? 'Social' : 'Writing',
      did: `did:plc:app${i}`,
    }))

    it('returns all apps sorted by title without an Iris client', async () => {
      await using fixture = await setup({ apps })
      fixture.ctx.irisClient = undefined
      using external = vi.spyOn(
        fixture.hydrator,
        'hydrateEmbedExternalViewFromUris',
      )
      const { status, headers, body } = await fixture.queryApps()
      expect(status).toBe(200)
      expect(headers.get('atproto-content-labelers')).toBe(`${labeler};redact`)
      expect(body.apps.map(({ id }) => id)).toEqual(
        apps.map(({ id }) => id).toReversed(),
      )
      expect(body.apps.every(({ profile }) => profile)).toBe(true)
      expect(external).not.toHaveBeenCalled()
      expect(fixture.iris.fetchMock).not.toHaveBeenCalled()
      expect(fixture.fetchMock).toHaveBeenCalledOnce()
      expect(new Request(...fixture.fetchMock.mock.calls[0]).url).toBe(service)
    })

    test.each([false, true])(
      'returns the first 10 featured apps in worker order (authenticated: %s)',
      async (authenticated) => {
        await using fixture = await setup({
          apps: [
            { id: 'category-only', category: 'featured', featured: false },
            { id: 'missing-flag', featured: undefined },
            { id: 'string-flag', featured: 'true' },
            { id: 'invalid', featured: true, did: 'invalid' },
            ...apps.map((app) => ({ ...app, featured: true })),
          ],
        })
        using profiles = vi.spyOn(fixture.hydrator, 'hydrateProfilesDetailed')
        using external = vi.spyOn(
          fixture.hydrator,
          'hydrateEmbedExternalViewFromUris',
        )
        const { status, body } = await fixture.queryApps(authenticated, {
          category: 'featured',
        })
        expect(status).toBe(200)
        expect(body.apps.map(({ id }) => id)).toEqual(
          apps.slice(0, 10).map(({ id }) => id),
        )
        expect(body.apps.every(({ category }) => category === 'Social')).toBe(
          true,
        )
        expect(body.apps.every((card) => !('featured' in card))).toBe(true)
        expect(profiles).toHaveBeenCalledOnce()
        expect(profiles.mock.calls[0][0]).toEqual(
          apps.slice(0, 10).map(({ did }) => did),
        )
        expect(profiles.mock.calls[0][2]).toEqual({
          knownFollowersDids: apps.slice(0, 10).map(({ did }) => did),
        })
        expect(external).not.toHaveBeenCalled()
      },
    )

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

    it('returns valid avatar colors as the overlay color', async () => {
      await using fixture = await setup({
        apps: [
          { id: 'a', avatarColor: '#21DD67' },
          { id: 'b', avatarColor: 'red' },
          { id: 'c', avatarColor: null },
        ],
      })
      const { status, body } = await fixture.queryApps()
      expect(status).toBe(200)
      expect(body.apps).toEqual([
        { id: 'a', overlayColor: '#21DD67' },
        { id: 'b' },
        { id: 'c' },
      ])
    })

    test.each([
      { category: 'Writing', expected: ['11', '10'] },
      { category: 'writing', expected: [] },
      { category: 'unknown', expected: [] },
      { category: 'Featured', expected: [] },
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
      const { status, headers, body } = await fixture.query(true)
      expect(status).toBe(200)
      expect(headers.get('atproto-content-labelers')).toBe(`${labeler};redact`)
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
        'missing',
        'no',
        'string',
        'yes',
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
        {
          canonicalUri: atUri(
            author,
            site.standard.publication.$type,
            'untagged',
          ),
          tags: [],
        },
        {
          canonicalUri: atUri(
            author,
            site.standard.publication.$type,
            'general',
          ),
          tags: ['general'],
        },
        { canonicalUri: pubUri, tags: ['news-today'] },
        {
          canonicalUri: atUri(
            author,
            site.standard.publication.$type,
            'location',
          ),
          tags: ['Newsletter'],
        },
        {
          canonicalUri: atUri(author, site.standard.publication.$type, 'new'),
          tags: ['New'],
        },
        {
          canonicalUri: atUri(author, site.standard.publication.$type, 'news'),
          tags: ['news'],
        },
        {
          canonicalUri: atUri(author, site.standard.publication.$type, 'News'),
          tags: ['News'],
        },
      ]
      const names = new Map<AtUriString, string>([
        [
          atUri(author, site.standard.publication.$type, 'untagged'),
          'untagged',
        ],
        [atUri(author, site.standard.publication.$type, 'general'), 'general'],
        [atUri(author, site.standard.publication.$type, 'news'), 'news'],
        [atUri(author, site.standard.publication.$type, 'News'), 'News'],
      ])
      const roots = await selectedRoots('publications', entries, {}, headers)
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
        {
          canonicalUri: atUri(
            author,
            site.standard.publication.$type,
            'general',
          ),
          tags: ['general'],
          locations: [],
        },
        {
          canonicalUri: atUri(
            author,
            site.standard.publication.$type,
            'untagged',
          ),
          tags: ['news'],
        },
        {
          canonicalUri: atUri(
            author,
            site.standard.publication.$type,
            'location',
          ),
          locations: ['US'],
        },
      ]
      expect(await selectedRoots('publications', entries, us, topics)).toEqual([
        atUri(author, site.standard.publication.$type, 'location'),
        atUri(author, site.standard.publication.$type, 'untagged'),
        atUri(author, site.standard.publication.$type, 'general'),
        pubUri,
      ])
      expect(await selectedRoots('publications', entries, {}, topics)).toEqual([
        atUri(author, site.standard.publication.$type, 'untagged'),
        atUri(author, site.standard.publication.$type, 'general'),
        pubUri,
      ])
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
  it('returns empty sections for absent config sections', async () => {
    await using fixture = await setup()
    using lookup = vi.spyOn(fixture.dataplane, 'getRecordsByURI')
    expect(await fixture.query()).toEqual({
      status: 200,
      headers: expect.any(Headers),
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
      expect(body.livestreams.items).toEqual([])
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
          headers: expect.any(Headers),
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
  })

  it('fetches the configuration without following redirects, with a timeout', async () => {
    await using fixture = await setup()
    await fixture.query()
    await fixture.queryApps()

    expect(fixture.fetchMock).toHaveBeenCalledTimes(2)
    for (const [request] of fixture.fetchMock.mock.calls) {
      assert(request instanceof Request)
      expect(request.redirect).toBe('error')
      expect(request.signal).toBeInstanceOf(AbortSignal)
    }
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
})

describe('Atmosphere Explore ordering and caps', () => {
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
      first.body.publications.items.map(
        ({ view }) => view.associatedRefs?.[0]?.uri,
      ),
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
      second.body.publications.items.map(
        ({ view }) => view.associatedRefs?.[0]?.uri,
      ),
    ).toEqual(expected)
    expect(hydrate).toHaveBeenLastCalledWith(expected, expect.anything(), {
      knownInteractors: true,
    })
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

type Fixture = Awaited<ReturnType<typeof setup>>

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

// Feedback routing belongs to the recommendation source, not the item kind.
const feedbackFor = (
  kind?: app.bsky.unspecced.getAtmosphereRecommendations.$Params['kind'],
) => ({
  feedUri: `at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/atmosphere-${kind ?? 'activity'}`,
  feedDid: 'did:web:discover.bsky.app',
})

describe('Atmosphere recommendations', () => {
  test.each([undefined, 'articles', 'galleries', 'publications'] as const)(
    'filters muted authors without backfilling and preserves context (kind: %s)',
    async (kind) => {
      await using f = await setup()
      const visibleAuthor = 'did:plc:visible'
      const visible = atUri(
        visibleAuthor,
        site.standard.document.$type,
        'visible',
      )
      const visibleGallery = atUri(visibleAuthor, grainGallery.$type, 'visible')
      const visibleItem = atUri(
        visibleAuthor,
        grainGalleryItem.$type,
        'visible',
      )
      f.records.set(
        visible,
        site.standard.document.$build({
          title: 'Visible article',
          site: 'https://visible.example.com',
          publishedAt,
        }),
      )
      f.records.set(
        visibleGallery,
        grainGallery.$build({
          title: 'Visible gallery',
          createdAt: publishedAt,
        }),
      )
      f.records.set(
        visibleItem,
        grainGalleryItem.$build({
          gallery: visibleGallery,
          item: photoUri,
          createdAt: publishedAt,
        }),
      )
      // Use a photo owned by the visible author as well.
      const visiblePhoto = atUri(visibleAuthor, grainPhoto.$type, 'visible')
      f.records.set(visiblePhoto, f.records.get(photoUri)!)
      f.records.get(visibleItem)!.item = visiblePhoto
      f.galleryItems.set(visibleGallery, [visibleItem])
      const visiblePublication = atUri(
        visibleAuthor,
        site.standard.publication.$type,
        'visible',
      )
      f.records.set(visiblePublication, {
        ...f.records.get(pubUri)!,
        name: 'Visible publication',
      })
      const mutedRoot =
        kind === 'publications'
          ? pubUri
          : kind === 'galleries'
            ? galleryUri
            : docUri
      const visibleRoot =
        kind === 'publications'
          ? visiblePublication
          : kind === 'galleries'
            ? visibleGallery
            : visible
      const items = [
        { uri: mutedRoot, feedContext: 'muted' },
        { uri: visibleRoot, feedContext: 'visible' },
      ]
      f.iris.activityResponse = { items, recIdStr: 'mute-filtered' }
      f.iris.response = { articles: items, recIdStr: 'mute-filtered' }
      f.iris.galleryResponse = { galleries: items, recIdStr: 'mute-filtered' }
      f.iris.publicationResponse = {
        publications: items,
        recIdStr: 'mute-filtered',
      }
      f.mutedActors.add(author)
      const anonymous = await f.queryRecommendations(false, { kind })
      expect(anonymous.status).toBe(200)
      expect(anonymous.body.items).toHaveLength(2)
      const { status, body } = await f.queryRecommendations(true, { kind })
      expect(status).toBe(200)
      expect(body).toMatchObject({
        items: [
          {
            feedContext: 'visible',
            view: {
              title:
                kind === 'publications'
                  ? 'Visible publication'
                  : kind === 'galleries'
                    ? 'Visible gallery'
                    : 'Visible article',
            },
          },
        ],
        recIdStr: 'mute-filtered',
        ...feedbackFor(kind),
      })
      expect(body.items).toHaveLength(1)
      const capped = await f.queryRecommendations(true, { kind, limit: 1 })
      expect(capped.status).toBe(200)
      expect(capped.body).toEqual({
        items: [],
        recIdStr: 'mute-filtered',
        ...feedbackFor(kind),
      })
    },
  )

  test.each([
    { kind: undefined, dependency: 'publisher' },
    { kind: 'articles', dependency: 'publisher' },
    { kind: undefined, dependency: 'photo' },
    { kind: 'galleries', dependency: 'photo' },
  ] as const)(
    'omits the whole recommendation for a muted $dependency (kind: $kind)',
    async ({ kind, dependency }) => {
      await using f = await setup()
      const dependencyOwner = 'did:plc:dependency'
      const publication = atUri(
        dependencyOwner,
        site.standard.publication.$type,
        'publications',
      )
      const photo = atUri(dependencyOwner, grainPhoto.$type, 'photo')
      f.records.set(publication, f.records.get(pubUri)!)
      f.records.set(photo, f.records.get(photoUri)!)
      f.records.get(docUri)!.site = publication
      f.records.get(itemUri)!.item = photo
      const uri = dependency === 'publisher' ? docUri : galleryUri
      const items = [{ uri }]
      f.iris.activityResponse = { items, recIdStr: 'dependency' }
      f.iris.response = { articles: items, recIdStr: 'dependency' }
      f.iris.galleryResponse = { galleries: items, recIdStr: 'dependency' }
      const before = await f.queryRecommendations(true, { kind })
      expect(before.status).toBe(200)
      expect(before.body.items).toHaveLength(1)
      f.mutedActors.add(dependencyOwner)
      const { status, body } = await f.queryRecommendations(true, { kind })
      expect(status).toBe(200)
      expect(body).toEqual({
        items: [],
        recIdStr: 'dependency',
        ...feedbackFor(kind),
      })
    },
  )

  test.each([
    { kind: 'articles', authenticated: false },
    { kind: 'articles', authenticated: true },
    { kind: 'galleries', authenticated: false },
    { kind: 'galleries', authenticated: true },
    { kind: 'publications', authenticated: false },
    { kind: 'publications', authenticated: true },
  ] as const)(
    'selects $kind upstream before limit and preserves order (authenticated: $authenticated)',
    async ({ kind, authenticated }) => {
      await using f = await setup(curated)
      const secondGallery = seedGallery(f, 'second-gallery')
      const thirdGallery = seedGallery(f, 'third-gallery')
      f.iris.activityResponse = {
        items: [{ uri: kind === 'articles' ? galleryUri : docUri }],
        recIdStr: 'wrong-source',
      }
      f.iris.response = {
        articles: [doc2Uri, docUri, missingUri].map((uri, i) => ({
          uri,
          feedContext: `articles-source-${i}`,
        })),
        recIdStr: 'articles-selection',
      }
      f.iris.galleryResponse = {
        galleries: [secondGallery, galleryUri, thirdGallery].map((uri, i) => ({
          uri,
          feedContext: `galleries-source-${i}`,
        })),
        recIdStr: 'galleries-selection',
      }
      const secondPublication = atUri(
        author,
        site.standard.publication.$type,
        'second-publication',
      )
      f.records.set(secondPublication, {
        ...f.records.get(pubUri)!,
        name: 'Second publication',
      })
      f.iris.publicationResponse = {
        publications: [secondPublication, pubUri, pubUri].map((uri, i) => ({
          uri,
          feedContext: `publications-source-${i}`,
        })),
        recIdStr: 'publications-selection',
      }
      vi.mocked(Math.random).mockReturnValue(0)
      const { status, body } = await f.queryRecommendations(authenticated, {
        kind,
        limit: 2,
      })
      expect(status).toBe(200)
      expect(body).toMatchObject({
        recIdStr: `${kind}-selection`,
        ...feedbackFor(kind),
      })
      const expected = {
        articles: {
          titles: ['Second article', 'Article'],
          type: app.bsky.embed.external.viewArticle.$type,
        },
        galleries: {
          titles: ['second-gallery', 'Gallery'],
          type: app.bsky.embed.external.viewGallery.$type,
        },
        publications: {
          titles: ['Second publication', 'Publication'],
          type: app.bsky.embed.external.viewArticlePublication.$type,
        },
      }[kind]
      expect(body.items).toMatchObject(
        expected.titles.map((title) => ({ view: { title } })),
      )
      expect(body.items.map(({ view }) => view.$type)).toEqual([
        expected.type,
        expected.type,
      ])
      expect(body.items.map(({ feedContext }) => feedContext)).toEqual([
        `${kind}-source-0`,
        `${kind}-source-1`,
      ])
      const [input, init] = f.iris.fetchMock.mock.calls[0]
      const url = new URL(new Request(input, init).url)
      expect(url.pathname).toBe(
        `/xrpc/${
          kind === 'articles'
            ? app.bsky.unspecced.getAtmosphereExploreArticleRecommendations.$lxm
            : kind === 'galleries'
              ? app.bsky.unspecced.getAtmosphereExploreGalleryRecommendations
                  .$lxm
              : app.bsky.unspecced
                  .getAtmosphereExplorePublicationRecommendations.$lxm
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
    const { status, body } = await f.queryRecommendations(false, {
      kind: 'galleries',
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

  test.each(['articles', 'galleries', 'publications'] as const)(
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
        recIdStr: 'articles-filtered',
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
        recIdStr: 'galleries-filtered',
      }
      const malformedPublication = atUri(
        author,
        site.standard.publication.$type,
        'malformed',
      )
      f.records.set(malformedPublication, {
        $type: site.standard.publication.$type,
        name: 'Malformed publication without a URL',
      })
      f.iris.publicationResponse = {
        publications: [
          docUri,
          galleryUri,
          photoUri,
          atUri(author, site.standard.publication.$type, 'missing'),
          malformedPublication,
          `at://author.test/${site.standard.publication.$type}/publication`,
          `at://${author}/${site.standard.publication.$type}`,
          `${pubUri}?query=1`,
          pubUri,
          pubUri,
        ].map((uri, i) => ({ uri, feedContext: `source-${i}` })),
        recIdStr: 'publications-filtered',
      }
      const { status, body } = await f.queryRecommendations(true, { kind })
      expect(status).toBe(200)
      expect(body.items).toHaveLength(1)
      expect(body.items[0].view.$type).toBe(
        kind === 'articles'
          ? app.bsky.embed.external.viewArticle.$type
          : kind === 'galleries'
            ? app.bsky.embed.external.viewGallery.$type
            : app.bsky.embed.external.viewArticlePublication.$type,
      )
      if (kind === 'publications') {
        expect(body.items[0].feedContext).toBe('source-8')
      }
      expect(body.recIdStr).toBe(`${kind}-filtered`)
    },
  )

  test.each([
    'article',
    'gallery',
    'publication',
    'photo',
    'photos',
    'app',
    'apps',
    'video',
    'Articles',
    ' ',
    '',
  ])(
    'rejects unsupported or missing kind=%j through request validation',
    async (kind) => {
      await using f = await setup(curated)
      const { status, body } = await f.queryRecommendations(false, {
        kind,
      })
      expect(status).toBe(400)
      expect(body).toMatchObject({ error: 'InvalidRequest' })
      expect(f.iris.fetchMock).not.toHaveBeenCalled()
      expect(f.fetchMock).not.toHaveBeenCalled()
    },
  )

  it('populates viewer states without preview hydration and omits subscribed publications', async () => {
    await using fixture = await setup()
    fixture.iris.activityResponse = {
      items: [docUri, galleryUri, doc2Uri].map((uri) => ({ uri })),
      recIdStr: 'viewer-states',
    }
    fixture.iris.publicationResponse = {
      publications: [{ uri: pubUri }],
      recIdStr: 'viewer-states',
    }
    // Mixed Activity carries articles and galleries; publications have their
    // own source.
    const query = async (authenticated: boolean) => {
      const mixed = await fixture.queryRecommendations(authenticated)
      const publications = await fixture.queryRecommendations(authenticated, {
        kind: 'publications',
      })
      expect(mixed.status).toBe(200)
      expect(publications.status).toBe(200)
      return [...mixed.body.items, ...publications.body.items]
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
    const anonymous = await query(false)
    expect(
      anonymous.map(({ view }) => {
        assert(
          app.bsky.embed.external.viewArticle.$isTypeOf(view) ||
            app.bsky.embed.external.viewGallery.$isTypeOf(view) ||
            app.bsky.embed.external.viewArticlePublication.$isTypeOf(view),
        )
        return view.viewer
      }),
    ).toEqual([undefined, undefined, undefined, undefined])
    const anonymousArticle = anonymous[0].view
    assert(app.bsky.embed.external.viewArticle.$isTypeOf(anonymousArticle))
    expect(anonymousArticle.publisher?.viewer).toBeUndefined()
    expect(byActor).not.toHaveBeenCalled()

    expect(await query(true)).toMatchObject([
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
    ).toHaveLength(2)
    expect(
      previews.mock.calls.every(
        ([req]) => req.collection === grainGalleryItem.$type,
      ),
    ).toBe(true)

    fixture.viewerActions.clear()
    expect(await query(true)).toMatchObject([
      { view: { viewer: {}, publisher: { viewer: {} } } },
      { view: { viewer: {} } },
      { view: { viewer: {}, publisher: { viewer: {} } } },
      { view: { viewer: {}, subscriptionCount: 4 } },
    ])
  })

  test.each([false, true])(
    'preserves mixed recommendation order without publications (authenticated: %s)',
    async (authenticated) => {
      await using f = await setup()
      f.iris.activityResponse = {
        items: [doc2Uri, galleryUri, pubUri, docUri].map((uri) => ({ uri })),
        recIdStr: 'mixed-rec',
      }
      using hydrate = vi.spyOn(f.hydrator, 'hydrateEmbedExternalViewFromUris')
      const { status, headers, body } = await f.queryRecommendations(
        authenticated,
        { limit: 4 },
      )
      expect(status).toBe(200)
      expect(body).toMatchObject({
        recIdStr: 'mixed-rec',
        ...feedbackFor(),
      })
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
      expect(new URL(request.url).searchParams.get('limit')).toBe('4')
      expect(f.fetchMock).not.toHaveBeenCalled()
    },
  )

  test.each(
    ([undefined, 'articles', 'galleries', 'publications'] as const).flatMap(
      (kind) => [
        { kind, langs: [] },
        { kind, langs: ['fr', 'de'] },
      ],
    ),
  )(
    'forwards request-scoped recommendation context (kind: $kind, langs: $langs)',
    async ({ kind, langs }) => {
      await using f = await setup()
      const iris = f.ctx.irisClient!
      using call = vi.spyOn(iris, 'call')
      const { status } = await f.queryRecommendations(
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
        kind === 'articles'
          ? app.bsky.unspecced.getAtmosphereExploreArticleRecommendations
          : kind === 'galleries'
            ? app.bsky.unspecced.getAtmosphereExploreGalleryRecommendations
            : kind === 'publications'
              ? app.bsky.unspecced
                  .getAtmosphereExplorePublicationRecommendations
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
    ([undefined, 'articles', 'galleries', 'publications'] as const).flatMap(
      (kind) => [
        { kind, authenticated: false },
        { kind, authenticated: true },
      ],
    ),
  )(
    'checks the screen gate before fetching (kind: $kind, authenticated: $authenticated)',
    async ({ kind, authenticated }) => {
      await using f = await setup(curated, false)
      expect(
        (await f.queryRecommendations(authenticated, { kind })).status,
      ).toBe(403)
      expect(f.iris.fetchMock).not.toHaveBeenCalled()
      expect(f.fetchMock).not.toHaveBeenCalled()
    },
  )

  test.each([undefined, 'articles', 'galleries', 'publications'] as const)(
    'returns 501 when Iris is unavailable for kind=%s',
    async (kind) => {
      await using f = await setup()
      f.ctx.irisClient = undefined
      expect((await f.queryRecommendations(false, { kind })).status).toBe(501)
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
    const { status, body } = await f.queryRecommendations()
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
    ([undefined, 'articles', 'galleries', 'publications'] as const).flatMap(
      (kind) =>
        ['takedown', 'actor', 'block', 'label'].map((unavailable) => ({
          kind,
          unavailable,
        })),
    ),
  )(
    'does not expose moderated recommendations (kind: $kind, unavailable: $unavailable)',
    async ({ kind, unavailable }) => {
      await using f = await setup(curated)
      f.iris.activityResponse = {
        items: [docUri, galleryUri, pubUri].map((uri) => ({ uri })),
        recIdStr: 'hidden-rec',
      }
      f.iris.response = { articles: [{ uri: docUri }], recIdStr: 'hidden-rec' }
      f.iris.galleryResponse = {
        galleries: [{ uri: galleryUri }],
        recIdStr: 'hidden-rec',
      }
      f.iris.publicationResponse = {
        publications: [{ uri: pubUri }],
        recIdStr: 'hidden-rec',
      }
      if (unavailable === 'takedown') {
        f.takenDown.add(docUri)
        f.takenDown.add(galleryUri)
        f.takenDown.add(pubUri)
      }
      if (unavailable === 'label') {
        for (const uri of [docUri, galleryUri, pubUri]) {
          f.labels.push({
            src: labeler,
            uri,
            val: '!takedown',
            cts: publishedAt,
          })
        }
      }
      if (unavailable === 'actor') f.takenDownActors.add(author)
      if (unavailable === 'block') f.blockedActors.add(author)
      const { status, body } = await f.queryRecommendations(true, { kind })
      expect(status).toBe(200)
      expect(body).toEqual({
        items: [],
        recIdStr: 'hidden-rec',
        ...feedbackFor(kind),
      })
    },
  )

  it('caps upstream results at the requested limit', async () => {
    await using f = await setup()
    f.iris.activityResponse = {
      items: [galleryUri, docUri].map((uri) => ({ uri })),
      recIdStr: 'capped',
    }
    const { status, body } = await f.queryRecommendations(false, {
      limit: 1,
    })
    expect(status).toBe(200)
    expect(body.items).toMatchObject([{ view: { title: 'Gallery' } }])
  })

  test.each([undefined, 'articles', 'galleries', 'publications'] as const)(
    'does not backfill a capped unsupported candidate for kind=%s',
    async (kind) => {
      await using f = await setup(curated)
      const items = [
        { uri: photoUri },
        {
          uri:
            kind === 'publications'
              ? pubUri
              : kind === 'galleries'
                ? galleryUri
                : docUri,
        },
      ]
      f.iris.activityResponse = { items, recIdStr: 'capped' }
      f.iris.response = { articles: items, recIdStr: 'capped' }
      f.iris.galleryResponse = { galleries: items, recIdStr: 'capped' }
      f.iris.publicationResponse = { publications: items, recIdStr: 'capped' }
      const { status, body } = await f.queryRecommendations(false, {
        kind,
        limit: 1,
      })
      expect(status).toBe(200)
      expect(body).toEqual({
        items: [],
        recIdStr: 'capped',
        ...feedbackFor(kind),
      })
      expect(f.fetchMock).not.toHaveBeenCalled()
    },
  )

  test.each(['articles', 'galleries', 'publications'] as const)(
    'preserves the recommendation ID without curated fallback for an empty %s selection',
    async (kind) => {
      await using f = await setup(curated)
      const { status, body } = await f.queryRecommendations(false, { kind })
      expect(status).toBe(200)
      expect(body).toEqual({
        items: [],
        recIdStr: `${kind}-123`,
        ...feedbackFor(kind),
      })
      expect(f.fetchMock).not.toHaveBeenCalled()
    },
  )

  it('passes mixed feedContext through from Iris and preserves the first duplicate', async () => {
    await using f = await setup()
    f.iris.activityResponse = {
      items: [
        { uri: galleryUri, feedContext: 'atmosphere_friends' },
        { uri: docUri },
        { uri: galleryUri, feedContext: 'later-gallery-context' },
        { uri: docUri, feedContext: 'later-article-context' },
        { uri: pubUri, feedContext: 'publication-context' },
        { uri: pubUri, feedContext: 'later-publication-context' },
      ],
      recIdStr: 'context',
    }
    const { status, body } = await f.queryRecommendations()
    expect(status).toBe(200)
    expect(body.items).toMatchObject([
      { view: { title: 'Gallery' }, feedContext: 'atmosphere_friends' },
      { view: { title: 'Article' } },
    ])
    expect(body.items).toHaveLength(2)
    expect(body.items[1]).not.toHaveProperty('feedContext')
  })

  test.each(
    ([undefined, 'articles', 'galleries', 'publications'] as const).flatMap(
      (kind) => [0, 101].map((limit) => ({ kind, limit })),
    ),
  )('rejects invalid limit=$limit for kind=$kind', async ({ kind, limit }) => {
    await using f = await setup()
    expect((await f.queryRecommendations(false, { kind, limit })).status).toBe(
      400,
    )
    expect(f.iris.fetchMock).not.toHaveBeenCalled()
    expect(f.fetchMock).not.toHaveBeenCalled()
  })

  test.each(
    ([undefined, 'articles', 'galleries', 'publications'] as const).flatMap(
      (kind) =>
        ['missing-id', 'invalid-uri'].map((invalid) => ({ kind, invalid })),
    ),
  )(
    'validates Iris responses even outside debug mode (kind: $kind, invalid: $invalid)',
    async ({ kind, invalid }) => {
      await using f = await setup()
      const field =
        kind === 'articles'
          ? 'articles'
          : kind === 'galleries'
            ? 'galleries'
            : kind === 'publications'
              ? 'publications'
              : 'items'
      const response =
        invalid === 'missing-id'
          ? { [field]: [] }
          : { [field]: [{ uri: 'not-an-at-uri' }], recIdStr: 'invalid' }
      f.iris.activityResponse = response
      f.iris.response = response
      f.iris.galleryResponse = response
      f.iris.publicationResponse = response
      using hydrate = vi.spyOn(f.hydrator, 'hydrateEmbedExternalViewFromUris')
      expect((await f.queryRecommendations(false, { kind })).status).toBe(502)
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
      recIdStr: 'articles',
    }
    const { status, body } = await f.queryRecommendations(true)
    expect(status).toBe(200)
    expect(body.items).toEqual([
      { view: expect.objectContaining({ title: 'Article' }) },
    ])
    expect(posts).not.toHaveBeenCalled()
  })
})
