import type { IncomingHttpHeaders } from 'node:http'
import { mapDefined, noUndefinedVals } from '@atproto/common'
import { type AtUriString, type DidString, l } from '@atproto/lex-schema'
import {
  ForbiddenError,
  MethodNotImplementedError,
  type Server,
  UpstreamFailureError,
  UpstreamTimeoutError,
} from '@atproto/xrpc-server'
import {
  createTimedFetch,
  fetchMaxSizeProcessor,
} from '@atproto-labs/fetch-node'
import { pipe } from '@atproto-labs/pipe'
import type { AppContext } from '../../../../context.js'
import {
  type HydrateCtx,
  type Hydrator,
  mergeStates,
} from '../../../../hydration/hydrator.js'
import { app, site } from '../../../../lexicons/index.js'
import {
  type HydrationFnInput,
  type PresentationFnInput,
  type SkeletonFnInput,
  createPipeline,
  noRules,
} from '../../../../pipeline.js'
import { recordUriOf } from '../../../../util/uris.js'
import type { Views } from '../../../../views/index.js'
import { resHeaders } from '../../../util.js'
import { isAtmosphereContentVisible } from './atmosphere-visibility.js'

const MAX_LIST_ITEMS = 10
const MAX_INPUT_ENTRIES = 100
// Bounds on fetching the configuration of the Atmosphere Explore service, on
// top of those of `ctx.federatedFetch` (5 MiB, and a longer backstop timeout):
// the configuration is small, and the service answers quickly.
const CONFIG_TIMEOUT = 5e3
const CONFIG_MAX_SIZE = 512 * 1024
const groupSchema = l.object({
  canonicalUri: l.optional(l.unknown()),
  tags: l.optional(l.array(l.string({ maxLength: 128 }), { maxLength: 100 })),
  locations: l.optional(
    l.array(l.string({ maxLength: 16 }), { maxLength: 100 }),
  ),
})
// @NOTE `did` hydrates the app's profile; null and absent mean no profile.
const appDidSchema = l.optional(l.nullable(l.string({ format: 'did' })))
// @NOTE Validate entries independently so one malformed item cannot fail siblings.
const configSchema = l.object({
  publications: l.optional(l.unknown()),
  apps: l.optional(l.unknown()),
})

export default function (server: Server, ctx: AppContext) {
  const getExplore = createPipeline(skeleton, hydration, noRules, presentation)
  const fetchExploreTabSkeleton = createFetchExploreTabSkeleton(ctx)

  server.add(app.bsky.unspecced.getAtmosphereExploreTab, {
    auth: ctx.authVerifier.standardReadOptional(),
    handler: async ({ auth, req, signal }) => {
      const viewer = auth.credentials.iss
      const features = ctx.featureGatesClient.scope(
        ctx.featureGatesClient.parseUserContextFromHandler({ viewer, req }),
      )
      if (!features.checkGate(features.Gate.AtmosphereScreenEndpointsEnable)) {
        throw new ForbiddenError('Atmosphere Explore is not enabled')
      }
      const service = ctx.cfg.atmosphereExploreTabService
      if (!service)
        throw new MethodNotImplementedError(
          'Atmosphere Explore service not configured',
        )
      let workerUrl: URL
      try {
        // @NOTE Location filtering happens locally; fetch the full config as-is.
        workerUrl = new URL(service)
      } catch {
        throw new UpstreamFailureError(
          'Unable to fetch Atmosphere Explore configuration',
        )
      }
      const hydrateCtx = await ctx.hydrator.createContext({
        viewer,
        labelers: ctx.reqLabelers(req),
        features,
        xrpcEndpoint: app.bsky.unspecced.getAtmosphereExploreTab.$lxm,
      })
      const result = await getExplore(
        {
          hydrateCtx,
          workerUrl,
          requestHeaders: req.headers,
          location: {
            countryCode: req.get('x-atproto-bsky-geo-country')?.trim(),
            regionCode: req.get('x-atproto-bsky-geo-region')?.trim(),
          },
          signal,
        },
        {
          hydrator: ctx.hydrator,
          views: ctx.views,
          fetchExploreTabSkeleton,
        },
      )
      return {
        encoding: 'application/json',
        body: result,
        headers: resHeaders({ labelers: hydrateCtx.labelers }),
      }
    },
  })
}

async function skeleton({
  ctx,
  params,
}: SkeletonFnInput<Context, Params>): Promise<SkeletonState> {
  const config = await ctx.fetchExploreTabSkeleton(
    params.workerUrl,
    params.signal,
  )
  const select = createSelector(params.location, params.requestHeaders)
  return {
    // @NOTE Randomize candidates within priority buckets before selection's cap.
    publications: shuffle(
      mapDefined(select(shuffle(config.publications)), ({ canonicalUri }) => {
        const uri = l.isAtUriString(canonicalUri)
          ? recordUriOf(canonicalUri, site.standard.publication.$type)
          : undefined
        return uri ? { uri } : undefined
      }),
    ),
    apps: config.apps.slice(0, MAX_LIST_ITEMS),
  }
}

async function hydration({
  ctx,
  params,
  skeleton,
}: HydrationFnInput<Context, Params, SkeletonState>) {
  const uris = [...new Set(skeleton.publications.map(({ uri }) => uri))]
  const dids = [...new Set(mapDefined(skeleton.apps, ({ did }) => did))]
  const [externalState, appProfileState] = await Promise.all([
    ctx.hydrator.hydrateEmbedExternalViewFromUris(uris, params.hydrateCtx, {
      knownInteractors: true,
    }),
    dids.length
      ? ctx.hydrator.hydrateProfilesDetailed(dids, params.hydrateCtx, {
          knownFollowersDids: dids,
        })
      : {},
  ])
  // @NOTE Detailed profile state wins any overlapping actor state.
  return mergeStates(externalState, appProfileState)
}

function presentation({
  ctx,
  skeleton,
  hydration: state,
}: PresentationFnInput<
  Context,
  Params,
  SkeletonState
>): app.bsky.unspecced.getAtmosphereExploreTab.$OutputBody {
  return {
    // @NOTE These sections remain required by the response lexicon.
    articles: { items: [] },
    photos: { items: [] },
    livestreams: { items: [] },
    publications: {
      items: mapDefined(skeleton.publications, ({ uri }) => {
        if (!isAtmosphereContentVisible(ctx.views, uri, state)) return
        const view = ctx.views.externalRecordView(uri, state)
        return view &&
          app.bsky.embed.external.viewArticlePublication.$isTypeOf(view)
          ? { featured: false, view }
          : undefined
      }),
    },
    apps: skeleton.apps.map(({ card, did }) => {
      const profile = did ? ctx.views.profileDetailed(did, state) : undefined
      return {
        id: card.id,
        title: card.title,
        description: card.description,
        logo: profile?.avatar ?? card.logo,
        backgroundImage: profile?.banner ?? card.backgroundImage,
        overlayColor: card.overlayColor,
        textColor: card.textColor,
        url: card.url,
        category: card.category,
        profile,
      }
    }),
  }
}

function createFetchExploreTabSkeleton({ federatedFetch }: AppContext) {
  const configFetch = pipe(
    createTimedFetch(CONFIG_TIMEOUT, federatedFetch),
    fetchMaxSizeProcessor(CONFIG_MAX_SIZE),
  )

  return async function fetchExploreTabSkeleton(
    url: URL,
    signal: AbortSignal,
  ): Promise<ExploreConfig> {
    try {
      const response = await configFetch(url, {
        headers: { accept: 'application/json' },
        redirect: 'error',
        signal,
      })
      if (!response.ok) {
        await response.body?.cancel()
        throw new UpstreamFailureError(
          `Atmosphere Explore service returned HTTP ${response.status}`,
        )
      }
      return normalizeConfig(await response.json())
    } catch (err) {
      if (err instanceof UpstreamFailureError) throw err
      if (
        err instanceof Error &&
        (err.name === 'TimeoutError' || err.name === 'AbortError')
      ) {
        throw new UpstreamTimeoutError('Atmosphere Explore request timed out')
      }
      throw new UpstreamFailureError(
        'Unable to fetch Atmosphere Explore configuration',
      )
    }
  }
}

type Group = l.Infer<typeof groupSchema>
type AppCard = app.bsky.unspecced.getAtmosphereExploreTab.AppCard
type AppEntry = { card: AppCard; did?: DidString }
type ExploreConfig = {
  publications: Group[]
  apps: AppEntry[]
}

/** Skip malformed worker entries, examining at most 100 per section. */
function normalizeConfig(body: unknown): ExploreConfig {
  const raw = configSchema.safeParse(body)
  const config = raw.success ? raw.value : {}
  const entries = (value: unknown): unknown[] =>
    Array.isArray(value) ? value.slice(0, MAX_INPUT_ENTRIES) : []
  return {
    publications: entries(config.publications).flatMap((entry) => {
      const result = groupSchema.safeParse(entry)
      return result.success ? [result.value] : []
    }),
    apps: entries(config.apps).flatMap((entry) => {
      const parsed = parseApp(entry)
      return parsed ? [parsed] : []
    }),
  }
}

const APP_CARD_FIELDS = [
  'id',
  'title',
  'description',
  'logo',
  'backgroundImage',
  'overlayColor',
  'textColor',
  'url',
  'category',
] as const

/** Keep featured cards' public fields and their optional internal profile DID. */
function parseApp(entry: unknown): AppEntry | undefined {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry))
    return
  const raw = entry as Record<string, unknown>
  if (raw.featured !== true) return
  const did = appDidSchema.safeParse(raw.did)
  if (!did.success) return
  const card = app.bsky.unspecced.getAtmosphereExploreTab.appCard.safeParse(
    noUndefinedVals(
      Object.fromEntries(APP_CARD_FIELDS.map((key) => [key, raw[key]])),
    ),
  )
  if (!card.success) return
  return { card: card.value, did: did.value ?? undefined }
}

type Context = {
  hydrator: Hydrator
  views: Views
  fetchExploreTabSkeleton: ReturnType<typeof createFetchExploreTabSkeleton>
}

type Params = {
  hydrateCtx: HydrateCtx
  workerUrl: URL
  requestHeaders: IncomingHttpHeaders
  location: { countryCode?: string; regionCode?: string }
  signal: AbortSignal
}

type SkeletonState = {
  publications: { uri: AtUriString }[]
  apps: AppEntry[]
}

function shuffle<T>(items: T[]): T[] {
  const shuffled = [...items]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }
  return shuffled
}

/** Select by location, topic, general, then untagged, before the hydration cap. */
function createSelector(
  location: Params['location'],
  headers: IncomingHttpHeaders,
) {
  const topics = parseTopics(headers['x-atproto-bsky-topics'])
  return (groups: Group[]): Group[] => {
    const buckets: Group[][] = [[], [], [], []]
    for (const group of groups) {
      const bucket = selectionBucket(group, location, topics)
      if (bucket !== undefined) buckets[bucket].push(group)
    }
    return buckets.flat().slice(0, MAX_LIST_ITEMS)
  }
}

function selectionBucket(
  { tags, locations }: Group,
  location: Params['location'],
  topics: Set<string>,
): 0 | 1 | 2 | 3 | undefined {
  if (locations?.length) {
    if (!matchesLocation(locations, location)) return
    return 0
  }
  if (tags?.some((tag) => topics.has(tag))) return 1
  if (tags?.includes('general')) return 2
  if (!tags?.length) return 3
}

function parseTopics(header: string | string[] | undefined): Set<string> {
  const topics = new Set<string>()
  for (const value of Array.isArray(header) ? header : [header ?? '']) {
    // @NOTE Clients may append `;<updatedAt>` metadata to the tag list.
    for (const token of value.split(';', 1)[0].split(',')) {
      const topic = token.trim()
      if (topic) topics.add(topic)
    }
  }
  return topics
}

/** Match a country or country-region; a region alone never matches. */
function matchesLocation(
  locations: string[] | undefined,
  { countryCode, regionCode }: Params['location'],
): boolean {
  const country = countryCode?.toUpperCase()
  if (!locations?.length || !country) return false
  let region = regionCode?.toUpperCase() || undefined
  if (region?.includes('-')) {
    const [regionCountry, subdivision] = region.split('-')
    region = regionCountry === country ? subdivision : undefined
  }
  return locations.some((location) => {
    const [locationCountry, locationRegion, ...rest] = location
      .toUpperCase()
      .split('-')
    if (rest.length || locationCountry !== country) return false
    return (
      locationRegion === undefined || (!!region && locationRegion === region)
    )
  })
}
