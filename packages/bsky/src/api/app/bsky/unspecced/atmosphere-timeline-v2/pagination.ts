import { mapDefined } from '@atproto/common'
import {
  type AtUriString,
  type DidString,
  isDidString,
} from '@atproto/lex-schema'
import { parseAtUriString } from '@atproto/syntax'
import { InvalidRequestError, UpstreamFailureError } from '@atproto/xrpc-server'
import type { AppContext } from '../../../../../context.js'
import { asInvalidRequest } from '../../../../../data-plane/index.js'
import type { HydrateCtxWithViewer } from '../../../../../hydration/hydrator.js'
import { app } from '../../../../../lexicons/index.js'
import {
  atmosphereWindow,
  groupAtmosphereActivities,
  referencedActors,
} from './grouping.js'
import { AtmosphereTimelineHydrator } from './hydration.js'

const BATCH_SIZE = 50
const MAX_BATCHES = 5
const INITIAL_RETAINED = 100
const SOFT_RETAINED_LIMIT = 200
const MAX_CURSOR_LENGTH = 8192
const MAX_NATIVE_CURSOR_LENGTH = 4096

type Root = {
  uri: AtUriString
  sortedAt: number
}

/** Consume whole native batches, then group only the visible activity on this page. */
export async function loadAtmosphereTimeline(
  ctx: Pick<AppContext, 'hydrator' | 'views' | 'cfg'>,
  hydrateCtx: HydrateCtxWithViewer,
  cursor: string | undefined,
  now: number,
  signal: AbortSignal,
): Promise<app.bsky.unspecced.getAtmosphereTimelineV2.$OutputBody> {
  const viewer = hydrateCtx.viewer as DidString
  let next = cursor === undefined ? undefined : decodeCursor(cursor, viewer)
  let terminal = false
  let batchesFetched = 0
  const roots: Root[] = []
  const seenUris = new Set<string>()
  const seenCursors = new Set<string>()
  const hydration = new AtmosphereTimelineHydrator(ctx, hydrateCtx, now, signal)

  async function fetchBatch() {
    batchesFetched++
    const requestCursor = next
    if (requestCursor !== undefined) seenCursors.add(requestCursor)
    const page = await ctx.hydrator.external
      .getAtmosphereTimeline(viewer, {
        limit: BATCH_SIZE,
        cursor: requestCursor,
      })
      .catch(asInvalidRequest())
    for (const item of page.items) {
      if (seenUris.has(item.uri)) continue
      const parsed = parseAtUriString(item.uri)
      if (
        !parsed.success ||
        !isDidString(parsed.value.authority) ||
        !parsed.value.collection ||
        !parsed.value.rkey ||
        parsed.value.query !== undefined ||
        parsed.value.hash !== undefined
      )
        continue
      seenUris.add(item.uri)
      roots.push({ uri: item.uri, sortedAt: item.sortedAt.getTime() })
    }
    next = page.cursor
    terminal = next === undefined
    if (
      next !== undefined &&
      (next.length > MAX_NATIVE_CURSOR_LENGTH || seenCursors.has(next))
    ) {
      throw new UpstreamFailureError('Invalid Atmosphere timeline continuation')
    }
  }

  while (
    roots.length < INITIAL_RETAINED &&
    !terminal &&
    batchesFetched < MAX_BATCHES
  )
    await fetchBatch()
  await hydration.hydrate(roots.map(({ uri }) => uri))
  const visible = () => roots.filter(({ uri }) => hydration.isVisible(uri))
  let visibleRoots = visible()
  while (
    !terminal &&
    batchesFetched < MAX_BATCHES &&
    roots.length <= SOFT_RETAINED_LIMIT &&
    !hasGap(visibleRoots, now)
  ) {
    const previousCount = roots.length
    await fetchBatch()
    await hydration.hydrate(roots.slice(previousCount).map(({ uri }) => uri))
    visibleRoots = visible()
  }
  const activities = mapDefined(visibleRoots, ({ uri, sortedAt }) =>
    hydration.activity(uri, sortedAt),
  )

  const feed = groupAtmosphereActivities(activities, now, hydration)
  return {
    feed,
    relatedViews: mapDefined(referencedActors(feed), (did) => {
      const profile = hydration.profile(did)
      return profile && app.bsky.actor.defs.profileViewBasic.$build(profile)
    }),
    cursor: terminal ? undefined : encodeCursor(next!, viewer),
  }
}

function hasGap(activities: { sortedAt: number }[], now: number): boolean {
  for (let index = 10; index < activities.length; index++) {
    const newer = activities[index - 1].sortedAt
    if (newer - activities[index].sortedAt > atmosphereWindow(now - newer))
      return true
  }
  return false
}

function encodeCursor(cursor: string, viewer: DidString): string {
  const encoded = Buffer.from(
    JSON.stringify({ v: 1, viewer, cursor }),
  ).toString('base64url')
  if (encoded.length > MAX_CURSOR_LENGTH) {
    throw new UpstreamFailureError('Atmosphere timeline cursor is too large')
  }
  return encoded
}

function decodeCursor(cursor: string, viewer: DidString): string {
  try {
    if (cursor.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(cursor))
      throw new Error()
    const bytes = Buffer.from(cursor, 'base64url')
    if (bytes.toString('base64url') !== cursor) throw new Error()
    const value: unknown = JSON.parse(bytes.toString('utf8'))
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !('v' in value) ||
      value.v !== 1 ||
      !('viewer' in value) ||
      value.viewer !== viewer ||
      !('cursor' in value) ||
      typeof value.cursor !== 'string' ||
      !value.cursor.length ||
      value.cursor.length > MAX_NATIVE_CURSOR_LENGTH ||
      Object.keys(value).length !== 3
    )
      throw new Error()
    return value.cursor
  } catch {
    throw new InvalidRequestError('Invalid Atmosphere timeline cursor')
  }
}
