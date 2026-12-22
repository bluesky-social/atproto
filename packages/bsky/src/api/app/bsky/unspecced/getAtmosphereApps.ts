import { mapDefined, noUndefinedVals } from '@atproto/common'
import { type DidString, l } from '@atproto/lex-schema'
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
import { app } from '../../../../lexicons/index.js'
import { resHeaders } from '../../../util.js'

const MAX_INPUT_ENTRIES = 100
// Bounds on fetching the configuration of the Atmosphere Explore service, on
// top of those of `ctx.federatedFetch` (5 MiB, and a longer backstop timeout):
// the configuration is small, and the service answers quickly.
const CONFIG_TIMEOUT = 5e3
const CONFIG_MAX_SIZE = 512 * 1024
const MAX_FEATURED_APPS = 10
const HEX_COLOR = /^#[0-9a-f]{6}$/i
const configSchema = l.object({ apps: l.optional(l.unknown()) })
const appDidSchema = l.optional(l.nullable(l.string({ format: 'did' })))
type AppCard = app.bsky.unspecced.getAtmosphereApps.AppCard
type AppEntry = { card: AppCard; did?: DidString; featured: boolean }
const titleCollator = new Intl.Collator('en', {
  sensitivity: 'base',
  numeric: true,
})

export default function (server: Server, ctx: AppContext) {
  const fetchApps = createFetchApps(ctx)

  server.add(app.bsky.unspecced.getAtmosphereApps, {
    auth: ctx.authVerifier.standardReadOptional(),
    handler: async ({ auth, params, req, signal }) => {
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
        xrpcEndpoint: app.bsky.unspecced.getAtmosphereApps.$lxm,
      })
      const allApps = await fetchApps(workerUrl, signal)
      let apps: AppEntry[]
      if (params.category === 'featured') {
        // Featured apps keep the worker's curated order.
        apps = allApps
          .filter(({ featured }) => featured)
          .slice(0, MAX_FEATURED_APPS)
      } else {
        apps = (
          params.category === undefined
            ? allApps
            : allApps.filter(({ card }) => card.category === params.category)
        ).toSorted(compareTitles)
      }
      const dids = [...new Set(mapDefined(apps, ({ did }) => did))]
      const state = dids.length
        ? await ctx.hydrator.hydrateProfilesDetailed(dids, hydrateCtx, {
            knownFollowersDids: dids,
          })
        : { ctx: hydrateCtx }
      return {
        encoding: 'application/json',
        body: {
          apps: apps.map(({ card, did }) => {
            const profile = did
              ? ctx.views.profileDetailed(did, state)
              : undefined
            return {
              ...card,
              logo: profile?.avatar ?? card.logo,
              banner: profile?.banner ?? card.banner,
              profile,
            }
          }),
        },
        headers: resHeaders({ labelers: hydrateCtx.labelers }),
      }
    },
  })
}

function createFetchApps({ federatedFetch }: AppContext) {
  const configFetch = pipe(
    createTimedFetch(CONFIG_TIMEOUT, federatedFetch),
    fetchMaxSizeProcessor(CONFIG_MAX_SIZE),
  )

  return async function fetchApps(
    url: URL,
    signal: AbortSignal,
  ): Promise<AppEntry[]> {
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
      const config = configSchema.safeParse(await response.json())
      if (!config.success || !Array.isArray(config.value.apps)) return []
      return mapDefined(config.value.apps.slice(0, MAX_INPUT_ENTRIES), parseApp)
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

// Alphabetical by title; untitled apps sort last. Ties keep worker order.
function compareTitles(a: AppEntry, b: AppEntry): number {
  if (a.card.title === undefined || b.card.title === undefined) {
    return (
      Number(a.card.title === undefined) - Number(b.card.title === undefined)
    )
  }
  return titleCollator.compare(a.card.title, b.card.title)
}

const APP_CARD_FIELDS = [
  'id',
  'title',
  'description',
  'logo',
  'url',
  'category',
] as const

function parseApp(entry: unknown): AppEntry | undefined {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry))
    return
  const raw = entry as Record<string, unknown>
  const did = appDidSchema.safeParse(raw.did)
  if (!did.success) return
  // @NOTE Never trust upstream profile data; only the DID drives hydration.
  const card = app.bsky.unspecced.getAtmosphereApps.appCard.safeParse(
    noUndefinedVals({
      ...Object.fromEntries(APP_CARD_FIELDS.map((key) => [key, raw[key]])),
      banner: raw.backgroundImage,
    }),
  )
  if (!card.success) return
  // @NOTE The CMS avatarColor becomes overlayColor; an invalid one is dropped, not the card.
  const avatarColor =
    typeof raw.avatarColor === 'string' && HEX_COLOR.test(raw.avatarColor)
      ? raw.avatarColor
      : undefined
  return {
    card: avatarColor
      ? { ...card.value, overlayColor: avatarColor }
      : card.value,
    did: did.value ?? undefined,
    featured: raw.featured === true,
  }
}
