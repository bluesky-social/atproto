import assert from 'node:assert'
import { chunkArray, dedupeStrs, mapDefined } from '@atproto/common'
import { type NsidString, atUri, isDidString } from '@atproto/lex-schema'
import {
  AtUri,
  type AtUriString,
  type DidString,
  type UriString,
  parseAtUriString,
} from '@atproto/syntax'
import { NOTIFICATION_REASON } from '../api/app/bsky/notification/constants.js'
import type { RawNotification } from '../api/app/bsky/notification/grouping/grouping.js'
import type { DataPlaneClient } from '../data-plane/client/index.js'
import type {
  FeatureGatesClient,
  ScopedFeatureGatesClient,
} from '../feature-gates/index.js'
import { app, chat, com, place, site, social } from '../lexicons/index.js'
import { hydrationLogger } from '../logger.js'
import type {
  Bookmark as BookmarkLex,
  BookmarkInfo,
  Notification,
  RecordRef,
} from '../proto/bsky_pb.js'
import { type HydrationXrpcEndpoint, events } from '../telemetry/events.js'
import { requiresWebpageAssociations } from '../util/external/validation.js'
import {
  hasPublicDidAuthority,
  recordUriOf,
  uriToDid,
  uriToDid as didFromUri,
} from '../util/uris.js'
import type { ParsedLabelers } from '../util.js'
import { MAX_PROFILE_LINKS } from '../views/profile-link-rules.js'
import {
  type ProfileRecord,
  isListRuleType,
  isRecordEmbedType,
  isRecordWithMediaType,
} from '../views/types.js'
import {
  type ActivitySubscriptionStates,
  ActorHydrator,
  type Actors,
  type KnownFollowersStates,
  type KnownLikersStates,
  type ProfileAggs,
  type ProfileLinks,
  type ProfileViewerState,
  type ProfileViewerStates,
} from './actor.js'
import {
  EXTERNAL_HYDRATION_LIMITS,
  type ExternalHydrationLevel,
  type ExternalHydrationOptions,
  type ExternalHydrationTracker,
  ExternalHydrator,
  type ExternalKnownInteractors,
  type ExternalPublicationSubscriptions,
  type ExternalRecordBacklinkCounts,
  type ExternalRecordBacklinks,
  type ExternalRecordLikes,
  type ExternalRecords,
  type ExternalRecordsByRef,
  MAX_CONCURRENT_BACKLINK_REQUESTS,
  MAX_EXTERNAL_HYDRATION_PASSES,
  type WebpageAssociations,
  actionExternalRecordTakedowns,
  externalAssociatedRefsFromPosts,
  genericRecordKey,
  trackExternalHydration,
  webpageAssociationUrlsFromPosts,
} from './external.js'
import {
  type FeedGenAggs,
  type FeedGenViewerStates,
  type FeedGens,
  FeedHydrator,
  type FeedItem,
  type GetPostsHydrationOptions,
  type Likes,
  type Post,
  type PostAggs,
  type PostViewCounts,
  type PostViewerStates,
  type Postgates,
  type Posts,
  type Reposts,
  type ThreadContexts,
  type ThreadRef,
  type Threadgates,
} from './feed.js'
import {
  type BlockEntry,
  type Follows,
  GraphHydrator,
  type ListAggs,
  type ListItems,
  type ListMembershipState,
  type ListMembershipStates,
  type ListViewerStates,
  type Lists,
  type RelationshipPair,
  type StarterPackAggs,
  type StarterPacks,
  type Verifications,
} from './graph.js'
import {
  LabelHydrator,
  type LabelerAggs,
  type LabelerViewerStates,
  type Labelers,
  Labels,
} from './label.js'
import {
  HydrationMap,
  type ItemRef,
  type RecordInfo,
  getStarterPackUriFromNotification,
  mergeManyMaps,
  mergeMaps,
  mergeNestedMaps,
  parseDate,
  urisByCollection,
} from './util.js'

export class HydrateCtx {
  labelers = this.vals.labelers
  viewer = this.vals.viewer
  includeTakedowns = this.vals.includeTakedowns
  overrideIncludeTakedownsForActor = this.vals.overrideIncludeTakedownsForActor
  include3pBlocks = this.vals.include3pBlocks
  skipViewerBlocks = this.vals.skipViewerBlocks
  includeDebugField = this.vals.includeDebugField
  features = this.vals.features
  xrpcEndpoint = this.vals.xrpcEndpoint
  constructor(private vals: HydrateCtxVals) {}
  // Convenience with use with dataplane.getActors cache control
  get skipCacheForViewer() {
    if (!this.viewer) return
    return [this.viewer]
  }
  copy<V extends Partial<HydrateCtxVals>>(vals?: V): HydrateCtx & V {
    return new HydrateCtx({ ...this.vals, ...vals }) as HydrateCtx & V
  }
}

export type HydrateCtxWithViewer = HydrateCtx & { viewer: string }

export type HydrateCtxVals = {
  labelers: ParsedLabelers
  viewer: DidString | null
  includeTakedowns?: boolean
  overrideIncludeTakedownsForActor?: boolean
  include3pBlocks?: boolean
  skipViewerBlocks?: boolean
  includeDebugField?: boolean
  features: ScopedFeatureGatesClient
  /** Set by handlers from their method's `$lxm`, never from request input. */
  xrpcEndpoint?: HydrationXrpcEndpoint
}

export type ListItemSubjectOptOuts = HydrationMap<AtUriString, true>

export type HydrationState = {
  ctx?: HydrateCtx
  actors?: Actors
  profileViewers?: ProfileViewerStates
  profileAggs?: ProfileAggs
  posts?: Posts
  postAggs?: PostAggs
  postViewCounts?: PostViewCounts
  postViewers?: PostViewerStates
  threadContexts?: ThreadContexts
  postBlocks?: PostBlocks
  reposts?: Reposts
  follows?: Follows
  followBlocks?: FollowBlocks
  threadgates?: Threadgates
  postgates?: Postgates
  lists?: Lists
  listAggs?: ListAggs
  listMemberships?: ListMembershipStates
  listViewers?: ListViewerStates
  listItems?: ListItems
  listItemSubjectOptOuts?: ListItemSubjectOptOuts
  likes?: Likes
  likeBlocks?: LikeBlocks
  labels?: Labels
  feedgens?: FeedGens
  feedgenViewers?: FeedGenViewerStates
  feedgenAggs?: FeedGenAggs
  starterPacks?: StarterPacks
  starterPackAggs?: StarterPackAggs
  profileLinks?: ProfileLinks
  labelers?: Labelers
  labelerViewers?: LabelerViewerStates
  labelerAggs?: LabelerAggs
  knownFollowers?: KnownFollowersStates
  knownLikers?: KnownLikersStates
  activitySubscriptions?: ActivitySubscriptionStates
  bidirectionalBlocks?: BidirectionalBlocks
  verifications?: Verifications
  bookmarks?: Bookmarks
  externalRecords?: ExternalRecords
  externalRecordsByRef?: ExternalRecordsByRef
  /** Available backlink source URIs per target, potentially from a partial page. */
  externalRecordBacklinks?: ExternalRecordBacklinks
  externalRecordBacklinkCounts?: ExternalRecordBacklinkCounts
  externalKnownInteractors?: ExternalKnownInteractors
  externalRecordLikes?: ExternalRecordLikes
  externalPublicationSubscriptions?: ExternalPublicationSubscriptions
  /** Saved webpage associations by embed URL; absent when unknown. */
  webpageAssociations?: WebpageAssociations
}

type HydrateKnownLikersOptions = {
  subjectUris: AtUriString[]
}

type HydratePostsOptions = Pick<
  GetPostsHydrationOptions,
  'processDynamicTagsForView'
> & {
  knownLikers?: HydrateKnownLikersOptions
  skipReplyBlocks?: boolean
  /** Keep associated posts from expanding into another modality graph. */
  skipExternalHydration?: boolean
  externalSeenRecordKeys?: Set<string>
  externalPublicationSubscriptions?: ExternalPublicationSubscriptions
}

type HydrateFeedItemsOptions = {
  /**
   * Hydrate known likers for the root post of each feed item, which is the
   * post itself when it does not reply to anything. Feed items only carry the
   * post URI, so the roots can only be resolved once the post records are
   * fetched, which is why this is a flag rather than a list of subjects.
   */
  knownLikers?: boolean
}

export type HydrateProfilesOptions = {
  // when set, restricts known followers hydration to this subset of dids
  knownFollowersDids?: DidString[]
  activitySubscriptions?: boolean
}

type ProfileHydrationLevel = 'basic' | 'profile' | 'detailed'

export type PostBlock = { embed: boolean; parent: boolean; root: boolean }
export type PostBlocks = HydrationMap<AtUriString, PostBlock>
type PostBlockPairs = {
  embed?: RelationshipPair
  parent?: RelationshipPair
  root?: RelationshipPair
}

export type LikeBlock = boolean
export type LikeBlocks = HydrationMap<AtUriString, LikeBlock>

export type FollowBlock = boolean
export type FollowBlocks = HydrationMap<AtUriString, FollowBlock>

export type BidirectionalBlocks = HydrationMap<
  DidString,
  HydrationMap<DidString, boolean>
>

export type Bookmark = {
  ref?: { key: string }
  subjectUri: string
  subjectCid: string
  indexedAt?: Date
}

// actor DID -> stash key -> bookmark
export type Bookmarks = HydrationMap<DidString, HydrationMap<string, Bookmark>>

/**
 * Additional config passed from `ServerConfig` to the `Hydrator` instance.
 * Values within this config object may be passed to other sub-hydrators.
 */
export type HydratorConfig = {
  postViewCountsStartAt?: Date
  debugFieldAllowedDids: Set<string>
  featureGatesClient: FeatureGatesClient
  needsReviewTagSources?: readonly DidString[]
}

export class Hydrator {
  actor: ActorHydrator
  external: ExternalHydrator
  feed: FeedHydrator
  graph: GraphHydrator
  label: LabelHydrator
  serviceLabelers: Set<string>
  config: HydratorConfig

  constructor(
    public dataplane: DataPlaneClient,
    serviceLabelers: readonly DidString[] = [],
    config: HydratorConfig,
  ) {
    this.config = config
    this.actor = new ActorHydrator(dataplane)
    this.external = new ExternalHydrator(dataplane)
    this.feed = new FeedHydrator(dataplane)
    this.graph = new GraphHydrator(dataplane)
    this.label = new LabelHydrator(dataplane, config.needsReviewTagSources)
    this.serviceLabelers = new Set(serviceLabelers)
  }

  // app.bsky.actor.defs#profileView
  // - profile viewer
  //   - list basic
  // Note: builds on the naive profile viewer hydrator and removes references to lists that have been deleted
  async hydrateProfileViewers(
    dids: DidString[],
    ctx: HydrateCtx,
  ): Promise<HydrationState> {
    const viewer = ctx.viewer
    if (!viewer) return {}
    const profileViewers = await this.actor.getProfileViewerStatesNaive(
      dids,
      viewer,
    )
    const listUris: AtUriString[] = []
    profileViewers.forEach((item) => {
      listUris.push(...listUrisFromProfileViewer(item))
    })
    const listState = await this.hydrateListsBasic(listUris, ctx)
    // if a list no longer exists or is not a mod list, then remove from viewer state
    profileViewers.forEach((item) => {
      removeNonModListsFromProfileViewer(item, listState)
    })

    return mergeStates(listState, {
      profileViewers,
      ctx,
    })
  }

  // app.bsky.actor.defs#profileView
  // - profile
  //   - list basic
  async hydrateProfiles(
    dids: DidString[],
    ctx: HydrateCtx,
    opts?: HydrateProfilesOptions,
  ): Promise<HydrationState> {
    return this.hydrateProfilesWorker(dids, ctx, 'profile', opts)
  }

  // app.bsky.actor.defs#profileViewBasic
  // - profile basic
  //   - profile
  //     - list basic
  async hydrateProfilesBasic(
    dids: DidString[],
    ctx: HydrateCtx,
    opts?: HydrateProfilesOptions,
  ): Promise<HydrationState> {
    return this.hydrateProfilesWorker(dids, ctx, 'basic', opts)
  }

  // app.bsky.actor.defs#profileViewDetailed
  // - profile detailed
  //   - profile
  //     - list basic
  //   - starterpack
  //     - profile
  //       - list basic
  //     - labels
  async hydrateProfilesDetailed(
    dids: DidString[],
    ctx: HydrateCtx,
    opts?: HydrateProfilesOptions,
  ): Promise<HydrationState> {
    return this.hydrateProfilesWorker(dids, ctx, 'detailed', opts)
  }

  private async hydrateProfilesWorker(
    dids: DidString[],
    ctx: HydrateCtx,
    level: ProfileHydrationLevel,
    opts?: HydrateProfilesOptions,
  ): Promise<HydrationState> {
    const detailed = level === 'detailed'
    const knownFollowersDids = opts?.knownFollowersDids
    const includeActivitySubscriptions = opts?.activitySubscriptions ?? false

    // Batch 1: known followers, profile counts, activity subscriptions.
    const knownFollowersPromise = knownFollowersDids?.length
      ? this.actor
          .getKnownFollowers(knownFollowersDids, ctx.viewer)
          .catch((err): KnownFollowersStates => {
            hydrationLogger.error(
              { err },
              'Failed to get known followers for profiles',
            )
            return new HydrationMap()
          })
      : Promise.resolve(undefined)

    const profileAggsPromise = detailed
      ? this.actor.getProfileAggregates(dids)
      : Promise.resolve(undefined)

    const activitySubscriptionsPromise = includeActivitySubscriptions
      ? this.actor
          .getActivitySubscriptions(dids, ctx.viewer)
          .catch((err): ActivitySubscriptionStates => {
            if (!detailed && opts?.activitySubscriptions) throw err
            hydrationLogger.error(
              { err },
              'Failed to get activity subscriptions state for profiles',
            )
            return new HydrationMap()
          })
      : Promise.resolve(undefined)

    const profilesPromise = (async () => {
      // Wait for known followers to collect their DIDs for batch 2.
      const knownFollowers = await knownFollowersPromise
      const subjectsToKnownFollowersMap = new Map<DidString, DidString[]>()
      knownFollowers?.forEach((known, did) => {
        if (known) subjectsToKnownFollowersMap.set(did, known.followers)
      })
      const allKnownFollowerDids = knownFollowers
        ? Array.from(knownFollowers.values())
            .filter(Boolean)
            .flatMap((f) => f!.followers)
        : []
      const allDids = Array.from(new Set(dids.concat(allKnownFollowerDids)))

      // Batch 2: profiles, bidirectional blocks between requested DIDs and their known followers.
      const profileStatePromise = this.hydrateProfileState(allDids, ctx)
      const bidirectionalBlocksPromise = knownFollowers
        ? this.hydrateBidirectionalBlocks(subjectsToKnownFollowersMap, ctx)
        : undefined

      // Batch 3: joined-via starter packs, profile links.
      const starterPackStatePromise = detailed
        ? (async () => {
            const state = await profileStatePromise
            const starterPackUriSet = new Set<AtUriString>()
            state.actors?.forEach((actor) => {
              if (actor?.profile?.joinedViaStarterPack) {
                starterPackUriSet.add(actor.profile.joinedViaStarterPack.uri)
              }
            })
            return this.hydrateStarterPacksBasic([...starterPackUriSet], ctx)
          })()
        : undefined
      const profileLinksPromises = detailed
        ? (async () => {
            const state = await profileStatePromise
            const linkUris = profileLinkUris(dids, state.actors)
            return Promise.all([
              this.actor
                .getProfileLinks(linkUris, ctx.includeTakedowns)
                .catch((err): ProfileLinks => {
                  hydrationLogger.error({ err }, 'Failed to get profile links')
                  return new HydrationMap()
                }),
              this.label.getLabelsForSubjects(linkUris, ctx.labelers),
            ])
          })()
        : undefined

      const [
        profileState,
        bidirectionalBlocks,
        starterPackState,
        [profileLinks, profileLinksLabels],
      ] = await Promise.all([
        profileStatePromise,
        bidirectionalBlocksPromise,
        starterPackStatePromise,
        profileLinksPromises || [],
      ])

      if (!ctx.includeTakedowns && profileLinks && profileLinksLabels) {
        actionTakedownLabels(
          [...profileLinks.keys()],
          profileLinks,
          profileLinksLabels,
        )
      }

      return mergeManyStates(profileState, starterPackState ?? {}, {
        knownFollowers,
        bidirectionalBlocks,
        profileLinks,
        labels: profileLinksLabels,
        ctx,
      })
    })()

    // Also await counts and subscriptions from batch 1.
    const [state, profileAggs, activitySubscriptions] = await Promise.all([
      profilesPromise,
      profileAggsPromise,
      activitySubscriptionsPromise,
    ])

    return mergeStates(state, {
      profileAggs,
      activitySubscriptions,
      ctx,
    })
  }

  private async hydrateProfileState(
    dids: DidString[],
    ctx: HydrateCtx,
  ): Promise<HydrationState> {
    /**
     * Special case here, we want to include takedowns in special cases, like
     * `getProfile`, since we throw client-facing errors later in the pipeline.
     */
    const includeTakedowns =
      ctx.includeTakedowns || ctx.overrideIncludeTakedownsForActor
    const [actors, labels, profileViewersState] = await Promise.all([
      this.actor.getActors(dids, {
        includeTakedowns,
        skipCacheForDids: ctx.skipCacheForViewer,
      }),
      this.label.getLabelsForSubjects(labelSubjectsForDid(dids), ctx.labelers),
      this.hydrateProfileViewers(dids, ctx),
    ])
    // Hydrate verification issuer actors so the verification view can expose
    // the issuer's current handle and displayName. Skipped when no hydrated
    // actor has any verifications, which is the common case.
    const issuerDids: DidString[] = []
    const issuerDidSet = new Set<DidString>()
    for (const actor of actors.values()) {
      if (!actor) continue
      for (const verification of actor.verifications) {
        const issuer = verification.issuer
        if (actors.has(issuer) || issuerDidSet.has(issuer)) continue
        issuerDidSet.add(issuer)
        issuerDids.push(issuer)
      }
    }
    if (issuerDids.length > 0) {
      const issuerActors = await this.actor.getActors(issuerDids, {
        includeTakedowns,
      })
      // Merge into actors without overwriting existing entries (the original
      // dids may have been fetched with skipCacheForDids, etc.).
      for (const [did, actor] of issuerActors) {
        if (!actors.has(did)) actors.set(did, actor)
      }
    }
    if (!includeTakedowns) {
      actionTakedownLabels(dids, actors, labels)
    }
    return mergeStates(profileViewersState ?? {}, {
      actors,
      labels,
      ctx,
    })
  }

  // app.bsky.graph.defs#listView
  // - list
  //   - profile basic
  async hydrateLists(
    uris: AtUriString[],
    ctx: HydrateCtx,
  ): Promise<HydrationState> {
    const [listsState, profilesState] = await Promise.all([
      this.hydrateListsBasic(uris, ctx, {
        skipAuthors: true, // handled via author profile hydration
      }),
      this.hydrateProfilesBasic(uris.map(didFromUri), ctx),
    ])
    return mergeStates(listsState, profilesState)
  }

  // app.bsky.graph.defs#listViewBasic
  // - list basic
  async hydrateListsBasic(
    uris: AtUriString[],
    ctx: HydrateCtx,
    opts?: { skipAuthors: boolean },
  ): Promise<HydrationState> {
    const includeAuthorDids = opts?.skipAuthors ? [] : uris.map(uriToDid)
    const [lists, listAggs, listViewers, labels, actors] = await Promise.all([
      this.graph.getLists(uris, ctx.includeTakedowns),
      this.graph.getListAggregates(uris.map((uri) => ({ uri }))),
      ctx.viewer ? this.graph.getListViewerStates(uris, ctx.viewer) : undefined,
      this.label.getLabelsForSubjects(
        [...uris, ...includeAuthorDids],
        ctx.labelers,
      ),
      this.actor.getActors(includeAuthorDids, {
        includeTakedowns: ctx.includeTakedowns,
        skipCacheForDids: ctx.skipCacheForViewer,
      }),
    ])

    if (!ctx.includeTakedowns) {
      actionTakedownLabels(uris, lists, labels)
      actionTakedownLabels(includeAuthorDids, actors, labels)
    }

    return { lists, listAggs, listViewers, labels, actors, ctx }
  }

  // app.bsky.graph.defs#listItemView
  // - list item
  //   - profile
  //     - list basic
  async hydrateListItems(
    uris: AtUriString[],
    ctx: HydrateCtx,
  ): Promise<HydrationState> {
    const listItems = await this.graph.getListItems(uris)
    const dids: DidString[] = []
    listItems.forEach((item) => {
      if (item) {
        dids.push(item.record.subject)
      }
    })
    const profileState = await this.hydrateProfiles(dids, ctx)
    return mergeStates(profileState, { listItems, ctx })
  }

  async hydrateListsMembership(
    uris: AtUriString[],
    did: DidString,
    ctx: HydrateCtx,
  ): Promise<HydrationState> {
    const [
      actorsHydrationState,
      listsHydrationState,
      { listitemUris: listItemUris },
    ] = await Promise.all([
      this.hydrateProfiles([did], ctx),
      this.hydrateLists(uris, ctx),
      this.dataplane.getListMembership({
        actorDid: did,
        listUris: uris,
      }),
    ])

    // mapping uri -> did -> { actorListItemUri }
    const listMemberships = new HydrationMap(
      uris.map((uri, i) => {
        const listItemUri = listItemUris[i] as '' | AtUriString
        return [
          uri,
          new HydrationMap<DidString, ListMembershipState>([
            listItemUri
              ? [did, { actorListItemUri: listItemUri }]
              : [did, null],
          ]),
        ]
      }),
    )

    return mergeManyStates(actorsHydrationState, listsHydrationState, {
      listMemberships,
      ctx,
    })
  }

  // app.bsky.feed.defs#postView
  // - post
  //   - profile
  //     - list basic
  //   - list
  //     - profile
  //       - list basic
  //   - feedgen
  //     - profile
  //       - list basic
  //   - mod service
  //     - profile
  //       - list basic
  async hydratePosts(
    refs: { uri: AtUriString }[],
    ctx: HydrateCtx,
    state: HydrationState = {},
    options: HydratePostsOptions = {},
  ): Promise<HydrationState> {
    const uris = refs.map((ref) => ref.uri)

    const knownLikersPromise = options.knownLikers
      ? this.hydrateKnownLikers(options.knownLikers, ctx)
      : undefined

    state.posts ??= new HydrationMap()
    let unavailableReplyRoots: Map<AtUriString, AtUriString> | undefined
    const addPostsToHydrationState = (posts: Posts) => {
      posts.forEach((post, uri) => {
        if (post && !options.skipReplyBlocks && !hasUsableReplyRefs(post)) {
          // @NOTE A child still needs the parent-to-root block even when we
          // cannot render its parent because the grandparent uses a handle.
          const rootUri = rootUriFromPost(post)
          if (rootUri && hasPublicDidAuthority(rootUri)) {
            unavailableReplyRoots ??= new Map()
            unavailableReplyRoots.set(uri, rootUri)
          }
          posts.set(uri, null)
          post = null
        }
        state.posts ??= new HydrationMap()
        state.posts.set(uri, post)
      })
    }

    // layer 0: the posts in the thread
    const postsLayer0 = await this.feed.getPosts(
      uris,
      ctx.includeTakedowns,
      state.posts,
      ctx.viewer,
      {
        processDynamicTagsForView: options.processDynamicTagsForView,
      },
    )
    addPostsToHydrationState(postsLayer0)

    const additionalRootUris = rootUrisFromPosts(postsLayer0) // supports computing threadgates
    const threadRootUris = new Set<AtUriString>()
    for (const [uri, post] of postsLayer0) {
      if (post) {
        threadRootUris.add(rootUriFromPost(post) ?? uri)
      }
    }
    const postUrisWithThreadgates = new Set<AtUriString>()
    for (const uri of threadRootUris) {
      const post = postsLayer0.get(uri)
      /*
       * Checking `post.hasThreadGate` is an optimization, which tells us that
       * this post has a threadgate record associated with it. `hydratePosts`
       * always hydrates root posts via `additionalRootUris`, so we try to
       * check the optimization flag were possible. If the post is unavailable
       * for whatever reason, we fall back to requesting threadgate records
       * that may not exist.
       */
      if (!post || post.hasThreadGate) {
        postUrisWithThreadgates.add(uri)
      }
    }

    // layer 1: first level embeds plus thread roots we haven't fetched yet
    const urisLayer1 = nestedRecordUrisFromPosts(postsLayer0)
    const urisLayer1ByCollection = urisByCollection(urisLayer1)
    const embedPostUrisLayer1 =
      urisLayer1ByCollection.get(app.bsky.feed.post.$type) ?? []
    const postsLayer1 = await this.feed.getPosts(
      [...embedPostUrisLayer1, ...additionalRootUris],
      ctx.includeTakedowns,
      state.posts,
    )
    addPostsToHydrationState(postsLayer1)

    // layer 2: second level embeds, ignoring any additional root uris we mixed-in to the previous layer
    const urisLayer2 = nestedRecordUrisFromPosts(
      postsLayer1,
      embedPostUrisLayer1,
    )
    const urisLayer2ByCollection = urisByCollection(urisLayer2)
    const embedPostUrisLayer2 =
      urisLayer2ByCollection.get(app.bsky.feed.post.$type) ?? []

    const [postsLayer2, threadgates] = await Promise.all([
      this.feed.getPosts(
        embedPostUrisLayer2,
        ctx.includeTakedowns,
        state.posts,
      ),
      this.feed.getThreadgatesForPosts([...postUrisWithThreadgates.values()]),
    ])
    addPostsToHydrationState(postsLayer2)

    // collect list/feedgen embeds, lists in threadgates, post record hydration
    const threadgateListUris = getListUrisFromThreadgates(threadgates)
    const nestedListUris = [
      ...(urisLayer1ByCollection.get(app.bsky.graph.list.$type) ?? []),
      ...(urisLayer2ByCollection.get(app.bsky.graph.list.$type) ?? []),
    ]
    const nestedFeedGenUris = [
      ...(urisLayer1ByCollection.get(app.bsky.feed.generator.$type) ?? []),
      ...(urisLayer2ByCollection.get(app.bsky.feed.generator.$type) ?? []),
    ]
    const nestedLabelerDids = [
      ...(urisLayer1ByCollection.get(app.bsky.labeler.service.$type) ?? []),
      ...(urisLayer2ByCollection.get(app.bsky.labeler.service.$type) ?? []),
    ].map(didFromUri)
    const nestedStarterPackUris = [
      ...(urisLayer1ByCollection.get(app.bsky.graph.starterpack.$type) ?? []),
      ...(urisLayer2ByCollection.get(app.bsky.graph.starterpack.$type) ?? []),
    ]
    const posts =
      mergeManyMaps(postsLayer0, postsLayer1, postsLayer2) ?? postsLayer0
    const allPostUris = [...posts.keys()]
    const allRefs = [
      ...refs,
      ...embedPostUrisLayer1.map(uriToRef), // supports aggregates on embed #viewRecords
      ...embedPostUrisLayer2.map(uriToRef),
    ]
    const viewCountsStartAt = this.config.postViewCountsStartAt
    const viewCountUris =
      ctx.viewer &&
      viewCountsStartAt &&
      viewCountsStartAt.getTime() <= Date.now()
        ? dedupeStrs(allRefs.map((ref) => ref.uri)).filter((uri) => {
            const post = posts.get(uri)
            return (
              didFromUri(uri) === ctx.viewer &&
              !!post &&
              post.indexedAt >= viewCountsStartAt &&
              post.sortedAt >= viewCountsStartAt
            )
          })
        : []
    const threadRefs = allRefs.map((ref) => ({
      ...ref,
      threadRoot: posts.get(ref.uri)?.record.reply?.root.uri ?? ref.uri,
    }))
    const postUrisWithPostgates = new Set<AtUriString>()
    for (const [uri, post] of posts) {
      if (post && post.hasPostGate) {
        postUrisWithPostgates.add(uri)
      }
    }

    // Collect known-liker profiles and author-liker block relationships.
    const knownLikers = await knownLikersPromise
    const knownLikerDids: DidString[] = []
    const authorsAndKnownLikersRelationships: RelationshipPair[] = []
    knownLikers?.forEach((knownLiker, uri) => {
      if (!knownLiker) return
      knownLikerDids.push(...knownLiker.actors)
      const authorDid = uriToDid(uri)
      for (const likerDid of knownLiker.actors) {
        authorsAndKnownLikersRelationships.push([authorDid, likerDid])
      }
    })

    const knownProfileDids = dedupeStrs([
      ...allPostUris.map(didFromUri),
      ...knownLikerDids,
    ])

    const webpageAssociationUrls = options.skipExternalHydration
      ? []
      : webpageAssociationUrlsFromPosts(
          requiresWebpageAssociations,
          postsLayer0,
          postsLayer1,
          postsLayer2,
        )

    const [
      postAggs,
      postViewCounts,
      postViewers,
      labels,
      {
        postBlocks,
        additionalRelationshipsBidirectionalBlocks:
          authorsAndKnownLikersBidirectionalBlocks,
      },
      profileState,
      listState,
      feedGenState,
      labelerState,
      starterPackState,
      postgates,
      externalState,
      webpageAssociations,
    ] = await Promise.all([
      this.feed.getPostAggregates(allRefs, ctx.viewer),
      this.feed.getPostViewCounts(viewCountUris),
      ctx.viewer
        ? this.feed.getPostViewerStates(threadRefs, ctx.viewer)
        : undefined,
      this.label.getLabelsForSubjects(allPostUris, ctx.labelers),
      this.hydratePostBlocks(posts, ctx, authorsAndKnownLikersRelationships, {
        skipReplyBlocks: options.skipReplyBlocks,
        unavailableReplyRoots,
      }),
      this.hydrateProfiles(knownProfileDids, ctx),
      this.hydrateLists([...nestedListUris, ...threadgateListUris], ctx),
      this.hydrateFeedGens(nestedFeedGenUris, ctx),
      this.hydrateLabelers(nestedLabelerDids, ctx),
      this.hydrateStarterPacksBasic(nestedStarterPackUris, ctx),
      this.feed.getPostgatesForPosts([...postUrisWithPostgates.values()]),
      options.skipExternalHydration
        ? {}
        : this.hydrateEmbedExternalViewFromRefs(
            externalAssociatedRefsFromPosts(
              postsLayer0,
              postsLayer1,
              postsLayer2,
            ),
            ctx,
            {
              hydration: 'detailed',
              seenRecordKeys: options.externalSeenRecordKeys,
              publicationSubscriptions:
                options.externalPublicationSubscriptions ??
                state.externalPublicationSubscriptions,
              recordLikes: state.externalRecordLikes,
            },
          ),
      // @TODO Drop `ctx` once the webpage associations kill switch is removed;
      // it is only passed for that gate.
      this.external.getWebpageAssociations(webpageAssociationUrls, ctx),
    ])
    if (!ctx.includeTakedowns) {
      actionTakedownLabels(allPostUris, posts, labels)
    }

    // combine all hydration state
    return mergeManyStates(
      externalState,
      profileState,
      listState,
      feedGenState,
      labelerState,
      starterPackState,
      {
        posts,
        postAggs,
        postViewCounts,
        postViewers,
        postBlocks,
        knownLikers,
        bidirectionalBlocks: authorsAndKnownLikersBidirectionalBlocks,
        labels,
        threadgates,
        postgates,
        webpageAssociations,
        ctx,
      },
    )
  }

  private async hydratePostBlocks(
    posts: Posts,
    ctx: HydrateCtx,
    additionalRelationships: RelationshipPair[] = [],
    opts?: {
      skipReplyBlocks?: boolean
      unavailableReplyRoots?: Map<AtUriString, AtUriString>
    },
  ): Promise<{
    postBlocks: PostBlocks
    additionalRelationshipsBidirectionalBlocks: BidirectionalBlocks
  }> {
    const postBlocks: PostBlocks = new HydrationMap()
    const postBlocksPairs = new Map<AtUriString, PostBlockPairs>()
    const relationships: RelationshipPair[] = []
    for (const [uri, item] of posts) {
      const post = item?.record
      const rootUri =
        post?.reply?.root.uri ?? opts?.unavailableReplyRoots?.get(uri)
      if (!post && !rootUri) continue
      const creator = didFromUri(uri)
      const postBlockPairs: PostBlockPairs = {}
      postBlocksPairs.set(uri, postBlockPairs)
      if (!opts?.skipReplyBlocks) {
        const parentUri = post?.reply?.parent.uri
        const parentDid = parentUri && didFromUri(parentUri)
        if (parentDid && parentDid !== creator) {
          const pair: RelationshipPair = [creator, parentDid]
          relationships.push(pair)
          postBlockPairs.parent = pair
        }
        const rootDid = rootUri && didFromUri(rootUri)
        if (rootDid && rootDid !== creator) {
          const pair: RelationshipPair = [creator, rootDid]
          relationships.push(pair)
          postBlockPairs.root = pair
        }
      }
      // 3p block for record embeds
      const embedUri = post && nestedRecordUri(post)
      if (embedUri) {
        const pair: RelationshipPair = [creator, didFromUri(embedUri)]
        relationships.push(pair)
        postBlockPairs.embed = pair
      }
    }
    relationships.push(...additionalRelationships)
    // replace embed/parent/root pairs with block state
    const blocks = await this.hydrateBidirectionalBlocks(
      pairsToMap(relationships),
      ctx,
    )
    for (const [uri, { embed, parent, root }] of postBlocksPairs) {
      postBlocks.set(uri, {
        embed: !!embed && !!isBlocked(blocks, embed),
        parent: !!parent && !!isBlocked(blocks, parent),
        root: !!root && !!isBlocked(blocks, root),
      })
    }

    const additionalRelationshipsBidirectionalBlocks: BidirectionalBlocks =
      new HydrationMap()
    for (const [source, targets] of pairsToMap(additionalRelationships)) {
      const didBlocks = new HydrationMap<DidString, boolean>()
      for (const target of targets) {
        didBlocks.set(target, blocks.get(source)?.get(target) ?? false)
      }
      additionalRelationshipsBidirectionalBlocks.set(source, didBlocks)
    }
    return {
      postBlocks,
      additionalRelationshipsBidirectionalBlocks,
    }
  }

  // app.bsky.feed.defs#feedViewPost
  // - post (+ replies w/ reply parent author)
  //   - profile
  //     - list basic
  //   - list
  //     - profile
  //       - list basic
  //   - feedgen
  //     - profile
  //       - list basic
  // - repost
  //   - profile
  //     - list basic
  //   - post
  //     - ...
  async hydrateFeedItems(
    items: FeedItem[],
    ctx: HydrateCtx,
    options: HydrateFeedItemsOptions = {},
  ): Promise<HydrationState> {
    // get posts, collect reply refs
    const posts = await this.feed.getPosts(
      items.map((item) => item.post.uri),
      ctx.includeTakedowns,
    )
    const rootUris: AtUriString[] = []
    const parentUris: AtUriString[] = []
    const postAndReplyRefs: ItemRef[] = []
    // The feed renders the root post above the feed item, so known likers are
    // hydrated for the root rather than for the feed item itself.
    const knownLikerSubjectUris: AtUriString[] = []
    posts.forEach((post, uri) => {
      if (!post || !hasUsableReplyRefs(post)) return
      postAndReplyRefs.push({ uri, cid: post.cid })
      if (post.record.reply) {
        rootUris.push(post.record.reply.root.uri)
        parentUris.push(post.record.reply.parent.uri)
        postAndReplyRefs.push(post.record.reply.root, post.record.reply.parent)
        knownLikerSubjectUris.push(post.record.reply.root.uri)
      } else {
        knownLikerSubjectUris.push(uri)
      }
    })
    // get replies, collect reply parent authors
    const replies = await this.feed.getPosts(
      [...rootUris, ...parentUris],
      ctx.includeTakedowns,
    )
    const replyParentAuthors: DidString[] = []
    parentUris.forEach((uri) => {
      const parent = replies.get(uri)
      if (!parent?.record.reply || !hasUsableReplyRefs(parent)) return
      replyParentAuthors.push(didFromUri(parent.record.reply.parent.uri))
    })
    // hydrate state for all posts, reposts, authors of reposts + reply parent authors
    const repostUris = mapDefined(items, (item) => item.repost?.uri)
    const [postState, repostProfileState, reposts] = await Promise.all([
      this.hydratePosts(
        postAndReplyRefs,
        ctx,
        {
          posts: replies.merge(posts), // avoids refetches while preserving feed-item metadata
        },
        {
          knownLikers: options.knownLikers
            ? { subjectUris: dedupeStrs(knownLikerSubjectUris) }
            : undefined,
        },
      ),
      this.hydrateProfiles(
        [...repostUris.map(didFromUri), ...replyParentAuthors],
        ctx,
      ),
      this.feed.getReposts(repostUris, ctx.includeTakedowns),
    ])
    return mergeManyStates(postState, repostProfileState, {
      reposts,
      ctx,
    })
  }

  /**
   * Hydrate the latest versions of external records, plus labels, profiles, and
   * their view dependencies. `hydrationPass` is the 1-based number of this
   * generic batch within the traversal (the root batch is pass 1); nested
   * batches continue the count. Nested passes share the caller's
   * `hydrationMetrics` tracker; without one, this call owns the traversal and
   * reports its totals. `options.hydration` (default `'detailed'`) applies to
   * the whole traversal and is propagated to every nested pass.
   */
  async hydrateEmbedExternalViewFromUris(
    uris: AtUriString[],
    ctx: HydrateCtx,
    options: ExternalHydrationOptions = {},
  ): Promise<HydrationState> {
    const {
      hydration = 'detailed',
      seenRecordKeys = new Set<string>(),
      hydrationPass = 1,
      hydrationMetrics,
      publicationSubscriptions = ctx.viewer ? new HydrationMap() : undefined,
      recordLikes = ctx.viewer ? new HydrationMap() : undefined,
      knownInteractors = false,
      knownInteractorsCache = knownInteractors && ctx.viewer
        ? new HydrationMap()
        : undefined,
    } = options
    return trackExternalHydration(
      'uris',
      ctx.xrpcEndpoint,
      hydrationMetrics,
      (hydrationMetrics) =>
        this.hydrateEmbedExternalView(
          uris.map(uriToRef),
          ctx,
          hydration,
          seenRecordKeys,
          hydrationPass,
          hydrationMetrics,
          publicationSubscriptions,
          recordLikes,
          knownInteractors ? knownInteractorsCache : undefined,
        ),
    )
  }

  /**
   * Like `hydrateEmbedExternalViewFromUris`, but accepts optional CID pins per
   * root. Pinned roots land only in `externalRecordsByRef`; unpinned roots and
   * URI dependencies are hydrated as latest versions by the URI path.
   */
  async hydrateEmbedExternalViewFromRefs(
    refs: ItemRef[],
    ctx: HydrateCtx,
    options: ExternalHydrationOptions = {},
  ): Promise<HydrationState> {
    const {
      hydration = 'detailed',
      seenRecordKeys = new Set<string>(),
      hydrationPass = 1,
      hydrationMetrics,
      publicationSubscriptions = ctx.viewer ? new HydrationMap() : undefined,
      recordLikes = ctx.viewer ? new HydrationMap() : undefined,
      knownInteractors = false,
      knownInteractorsCache = knownInteractors && ctx.viewer
        ? new HydrationMap()
        : undefined,
    } = options
    return trackExternalHydration(
      'refs',
      ctx.xrpcEndpoint,
      hydrationMetrics,
      (hydrationMetrics) =>
        this.hydrateEmbedExternalView(
          refs,
          ctx,
          hydration,
          seenRecordKeys,
          hydrationPass,
          hydrationMetrics,
          publicationSubscriptions,
          recordLikes,
          knownInteractors ? knownInteractorsCache : undefined,
        ),
    )
  }

  private async hydrateEmbedExternalView(
    refs: ItemRef[],
    ctx: HydrateCtx,
    hydration: ExternalHydrationLevel,
    seenRecordKeys: Set<string>,
    hydrationPass: number,
    hydrationMetrics: ExternalHydrationTracker,
    publicationSubscriptions: ExternalPublicationSubscriptions | undefined,
    recordLikes: ExternalRecordLikes | undefined,
    knownInteractorsCache: ExternalKnownInteractors | undefined,
  ): Promise<HydrationState> {
    // Filter at the entry point so each lookup runs at most once per shared
    // traversal, even for callers that did not prefilter their input. Null or
    // unavailable results stay seen as completed lookups. Nothing unseen means
    // no hydration work, and no pass is consumed.
    const items = takeUnseenRefs(refs, seenRecordKeys)
    if (!items.length) {
      return {
        ctx,
        externalPublicationSubscriptions: publicationSubscriptions,
        externalRecordLikes: recordLikes,
        externalKnownInteractors: knownInteractorsCache,
      }
    }
    // Get any bare URIs to fetch
    const byUriValues = items
      .filter(({ cid }) => cid === undefined)
      .map(({ uri }) => uri)
    // Get any exact refs to fetch
    const byRefValues = items.filter(isExactRef)
    // Pull out all URIs for label/profile hydration
    const allUris = dedupeStrs(items.map(({ uri }) => uri))

    // Get all the actors that are part of this hydration
    const dids = dedupeStrs(allUris.map(uriToDid))

    const fetchRecords = async () => {
      const [externalRecords, exactRecords] = await Promise.all([
        byUriValues.length
          ? this.external.getRecordsByURI(byUriValues, ctx.includeTakedowns)
          : undefined,
        byRefValues.length
          ? this.external.getRecordsByRef(byRefValues, ctx.includeTakedowns)
          : undefined,
      ])
      // Build the by-ref map used by some endpoints. Latest versions were not
      // requested exactly, so they are not marked as completed exact lookups,
      // and requested exact entries take precedence over them.
      const externalRecordsByRef: ExternalRecordsByRef = new HydrationMap()
      for (const [uri, info] of externalRecords ?? []) {
        if (!info) continue
        externalRecordsByRef.set(genericRecordKey({ uri, cid: info.cid }), info)
      }
      if (exactRecords) externalRecordsByRef.merge(exactRecords)
      return { externalRecords, externalRecordsByRef }
    }

    // Count this batch where its generic fetches are scheduled; a failed batch
    // was still attempted.
    hydrationMetrics.recordLookups += items.length
    hydrationMetrics.batches += 1
    hydrationMetrics.maxPass = Math.max(hydrationMetrics.maxPass, hydrationPass)
    const [{ externalRecords, externalRecordsByRef }, labels, profiles] =
      await Promise.all([
        fetchRecords(),
        this.label.getLabelsForSubjects(allUris, ctx.labelers),
        this.hydrateProfilesBasic(dids, ctx),
      ])

    // Merge record and profile state, then hide moderated records so they
    // trigger no dependency expansion.
    const baseState = mergeStates(profiles, {
      ctx,
      labels,
      externalRecords,
      externalRecordsByRef,
      externalPublicationSubscriptions: publicationSubscriptions,
      externalRecordLikes: recordLikes,
      externalKnownInteractors: knownInteractorsCache,
    })
    actionExternalRecordTakedowns(baseState, ctx.includeTakedowns)

    // Discover and hydrate any additional view dependencies
    const depsState = await this.hydrateExternalViewDependencies(
      baseState,
      items,
      ctx,
      {
        hydration,
        seenRecordKeys,
        hydrationPass,
        hydrationMetrics,
        publicationSubscriptions,
        recordLikes,
        knownInteractors: !!knownInteractorsCache,
        knownInteractorsCache,
      },
    )

    // A supplemental latest lookup returning the same URI and CID is the same
    // version, so it may replace an unavailable exact entry; other CIDs have
    // other keys and never satisfy a pin.
    return mergeStates(baseState, depsState)
  }

  /**
   * Discover view dependencies by URI collection and hydrate new URIs in a batch.
   * Returns additional state. Each input is inspected in the map matching its
   * identity: `(uri, cid)` refs in `externalRecordsByRef`, bare URIs in
   * `externalRecords`. Every pinned version is inspected, since versions of
   * one URI can reference different dependencies.
   *
   * `seenRecordKeys` prevents repeated lookups and cycles across nested passes,
   * but not a chain of distinct URIs; `MAX_EXTERNAL_HYDRATION_PASSES` bounds
   * that, as a guard against future association rules or unexpected expansion.
   * `hydrationPass` is the number of the generic batch that produced `state`
   * (1-based, default 1 for prehydrated state, which is treated as the root
   * batch); the next nested batch is `hydrationPass + 1`. `hydrationMetrics`
   * is shared as in `hydrateEmbedExternalViewFromUris`. `options.hydration`
   * (default `'detailed'`) decides, per collection, whether social-preview
   * samples are scheduled; backlink counts and content dependencies are
   * discovered at both levels.
   */
  async hydrateExternalViewDependencies(
    state: HydrationState,
    refs: ItemRef[],
    ctx: HydrateCtx,
    options: ExternalHydrationOptions = {},
  ): Promise<HydrationState> {
    const {
      hydration = 'detailed',
      seenRecordKeys = new Set<string>(),
      hydrationPass = 1,
      hydrationMetrics,
      publicationSubscriptions = state.externalPublicationSubscriptions ??
        (ctx.viewer ? new HydrationMap() : undefined),
      recordLikes = state.externalRecordLikes ??
        (ctx.viewer ? new HydrationMap() : undefined),
      knownInteractors = false,
      knownInteractorsCache = knownInteractors && ctx.viewer
        ? (state.externalKnownInteractors ?? new HydrationMap())
        : undefined,
    } = options
    return trackExternalHydration(
      'dependencies',
      ctx.xrpcEndpoint,
      hydrationMetrics,
      (hydrationMetrics) =>
        this.discoverExternalViewDependencies(
          state,
          refs,
          ctx,
          hydration,
          seenRecordKeys,
          hydrationPass,
          hydrationMetrics,
          publicationSubscriptions,
          recordLikes,
          knownInteractors ? knownInteractorsCache : undefined,
        ),
    )
  }

  private async discoverExternalViewDependencies(
    state: HydrationState,
    refs: ItemRef[],
    ctx: HydrateCtx,
    hydration: ExternalHydrationLevel,
    seenRecordKeys: Set<string>,
    hydrationPass: number,
    hydrationMetrics: ExternalHydrationTracker,
    publicationSubscriptions: ExternalPublicationSubscriptions | undefined,
    recordLikes: ExternalRecordLikes | undefined,
    knownInteractorsCache: ExternalKnownInteractors | undefined,
  ): Promise<HydrationState> {
    // Social-preview backlink sources to sample per target, each with its own
    // bound. A target with no samples still gets its aggregate count.
    const targets = new Map<
      AtUriString,
      { collection: NsidString; limit: number }[]
    >()
    const discoveredUris = new Set<AtUriString>()
    const publicationUris = new Set<AtUriString>()
    const documentUris = new Set<AtUriString>()
    const galleryUris = new Set<AtUriString>()

    const rootBatch = !hydrationMetrics.rootsCounted
    hydrationMetrics.rootsCounted = true
    for (const ref of refs) {
      /*
       *  Additional safety in case this method is ever called directly.
       *  `takeUnseenRefs` already populates this map, so this is a no-op under
       *  normal circumstances.
       */
      seenRecordKeys.add(genericRecordKey(ref))
      const { uri, cid } = ref
      const record = (
        cid === undefined
          ? state.externalRecords?.get(uri)
          : state.externalRecordsByRef?.get(genericRecordKey({ uri, cid }))
      )?.record
      if (rootBatch) {
        hydrationMetrics.roots += 1
        if (record) hydrationMetrics.rootsResolved += 1
      } else {
        hydrationMetrics.dependencies += 1
        if (record) hydrationMetrics.dependenciesResolved += 1
      }
      if (!record) continue
      const parsed = parseAtUriString(uri)
      if (
        !parsed.success ||
        !isDidString(parsed.value.authority) ||
        !parsed.value.rkey ||
        parsed.value.query !== undefined ||
        parsed.value.hash !== undefined
      ) {
        continue
      }

      /*
       * Collection-specific rules for discovering additional view dependencies.
       */
      const { collection } = parsed.value
      if (
        collection === site.standard.document.$type &&
        site.standard.document.$matches(record, { strict: false })
      ) {
        documentUris.add(uri)
        targets.set(uri, [])

        const publicationUri = recordUriOf(
          record.site,
          site.standard.publication.$type,
        )
        if (publicationUri) {
          discoveredUris.add(publicationUri)
          publicationUris.add(publicationUri)
        }
      } else if (
        collection === site.standard.publication.$type &&
        site.standard.publication.$matches(record, { strict: false })
      ) {
        publicationUris.add(uri)
        const limits =
          EXTERNAL_HYDRATION_LIMITS[site.standard.publication.$type]
        targets.set(
          uri,
          hydration === 'detailed'
            ? [
                {
                  collection: site.standard.graph.subscription.$type,
                  limit: limits.subscriberPreviews,
                },
              ]
            : [],
        )
      } else if (
        collection === place.stream.livestream.$type &&
        place.stream.livestream.$matches(record, { strict: false })
      ) {
        // Nothing to do atm
      } else if (
        collection === social.grain.gallery.$type &&
        social.grain.gallery.$matches(record, { strict: false })
      ) {
        galleryUris.add(uri)
        const limits = EXTERNAL_HYDRATION_LIMITS[social.grain.gallery.$type]
        // Membership items are content, sampled at every level.
        const samples: { collection: NsidString; limit: number }[] = []
        samples.push({
          collection: social.grain.gallery.item.$type,
          limit: limits.items,
        })
        targets.set(uri, samples)
      } else if (
        collection === social.grain.gallery.item.$type &&
        social.grain.gallery.item.$matches(record, { strict: false })
      ) {
        // Items have no backlinks; they only point at their photo.
        const photoUri = recordUriOf(record.item, social.grain.photo.$type)
        if (photoUri) discoveredUris.add(photoUri)
      } else if (
        // @NOTE Preview actions must not refetch pinned targets as latest.
        rootBatch &&
        collection === site.standard.graph.recommend.$type &&
        site.standard.graph.recommend.$matches(record, { strict: false })
      ) {
        const documentUri = recordUriOf(
          record.document,
          site.standard.document.$type,
        )
        if (documentUri) discoveredUris.add(documentUri)
      } else if (
        rootBatch &&
        collection === site.standard.graph.subscription.$type &&
        site.standard.graph.subscription.$matches(record, { strict: false })
      ) {
        const publicationUri = recordUriOf(
          record.publication,
          site.standard.publication.$type,
        )
        if (publicationUri) discoveredUris.add(publicationUri)
      } else if (
        rootBatch &&
        collection === social.grain.favorite.$type &&
        social.grain.favorite.$matches(record, { strict: false })
      ) {
        const galleryUri = recordUriOf(
          record.subject,
          social.grain.gallery.$type,
        )
        if (galleryUri) discoveredUris.add(galleryUri)
      }
    }

    const knownInteractorsPromise = this.hydrateExternalKnownInteractors(
      [
        { uris: documentUris, collection: site.standard.graph.recommend.$type },
        { uris: galleryUris, collection: social.grain.favorite.$type },
        {
          uris: publicationUris,
          collection: site.standard.graph.subscription.$type,
        },
      ],
      ctx,
      knownInteractorsCache,
      hydrationMetrics,
    )

    const viewerLookups = (
      [
        {
          uris: publicationUris,
          collection: site.standard.graph.subscription.$type,
          interactions: publicationSubscriptions,
        },
        {
          uris: documentUris,
          collection: site.standard.graph.recommend.$type,
          interactions: recordLikes,
        },
        {
          uris: galleryUris,
          collection: social.grain.favorite.$type,
          interactions: recordLikes,
        },
      ] as const
    ).map(async ({ uris, collection, interactions }) => {
      if (!interactions || !ctx.viewer) return
      const uncached = [...uris].filter((uri) => !interactions.has(uri))
      // @NOTE Reserve unknown outcomes before awaiting so shared request caches
      // never repeat lookups, including failed or truncated ones.
      for (const uri of uncached) interactions.set(uri, null)
      for (const batch of chunkArray(
        uncached,
        ExternalHydrator.MAX_BACKLINK_ACTOR_TARGETS_PER_REQUEST,
      )) {
        try {
          const result = await this.external.getAtmosphereBacklinksByActor(
            batch,
            ctx.viewer,
            collection,
          )
          for (const target of batch) {
            const interaction = result.backlinks
              .get(target)
              ?.find(
                (uri) =>
                  recordUriOf(uri, collection) && uriToDid(uri) === ctx.viewer,
              )
            interactions.set(
              target,
              interaction ?? (result.truncated ? null : false),
            )
          }
        } catch (err) {
          hydrationMetrics.partial = true
          hydrationLogger.warn(
            { err, collection },
            'failed to hydrate external record viewer state',
          )
        }
      }
    })

    let externalRecordBacklinks: ExternalRecordBacklinks | undefined
    let externalRecordBacklinkCounts: ExternalRecordBacklinkCounts | undefined
    if (targets.size) {
      const backlinks: ExternalRecordBacklinks = new HydrationMap()
      const queries = [...targets].flatMap(([uri, sources]) =>
        sources.map((source) => ({ uri, ...source })),
      )
      // @NOTE Backlink data is best effort: a failed lookup leaves its state
      // absent and builders render what remains.
      const [counts] = await Promise.all([
        this.external
          .getAtmosphereBacklinkCounts([...targets.keys()])
          .catch((err) => {
            hydrationMetrics.partial = true
            hydrationLogger.warn(
              { err },
              'failed to hydrate external record backlink counts',
            )
            return undefined
          }),
        (async () => {
          // @NOTE Bound fan-out as well as each sample; counts are independent.
          for (const batch of chunkArray(
            queries,
            MAX_CONCURRENT_BACKLINK_REQUESTS,
          )) {
            await Promise.all(
              batch.map(async ({ uri, collection, limit }) => {
                let page: Awaited<
                  ReturnType<ExternalHydrator['getAtmosphereBacklinks']>
                >
                try {
                  page = await this.external.getAtmosphereBacklinks(
                    uri,
                    collection,
                    { limit },
                  )
                } catch (err) {
                  hydrationMetrics.partial = true
                  hydrationLogger.warn(
                    { err, uri, collection },
                    'failed to hydrate external record backlinks',
                  )
                  return
                }
                const links = page.backlinks
                  .flatMap(({ uri }) => {
                    const link = recordUriOf(uri, collection)
                    return link ? [link] : []
                  })
                  .slice(0, limit)
                backlinks.set(
                  uri,
                  dedupeStrs([...(backlinks.get(uri) ?? []), ...links]),
                )
                links.forEach((link) => discoveredUris.add(link))
              }),
            )
          }
        })(),
        ...viewerLookups,
      ])
      externalRecordBacklinks = backlinks
      externalRecordBacklinkCounts = counts
    } else {
      await Promise.all(viewerLookups)
    }

    const newUris = [...discoveredUris].filter(
      (uri) => !seenRecordKeys.has(genericRecordKey({ uri })),
    )
    let nested: HydrationState = {}
    if (newUris.length && hydrationPass >= MAX_EXTERNAL_HYDRATION_PASSES) {
      // Keep the partial state. Skipped URIs are not marked seen: they were
      // never fetched.
      hydrationMetrics.capped = true
      hydrationLogger.warn(
        {
          hydrationPass,
          maxPasses: MAX_EXTERNAL_HYDRATION_PASSES,
          skipped: newUris.length,
        },
        'external hydration pass limit reached, skipping dependencies',
      )
    } else if (newUris.length) {
      try {
        nested = await this.hydrateEmbedExternalViewFromUris(newUris, ctx, {
          hydration,
          seenRecordKeys,
          hydrationPass: hydrationPass + 1,
          hydrationMetrics,
          publicationSubscriptions,
          recordLikes,
          knownInteractors: !!knownInteractorsCache,
          knownInteractorsCache,
        })
      } catch (err) {
        // Skip the whole batch; partial child state could miss moderation.
        hydrationMetrics.partial = true
        hydrationLogger.warn(
          { err, hydrationPass, skipped: newUris.length },
          'failed to hydrate external view dependencies',
        )
      }
    }

    return mergeManyStates(
      {
        ctx,
        externalRecordBacklinks,
        externalRecordBacklinkCounts,
        externalPublicationSubscriptions: publicationSubscriptions,
        externalRecordLikes: recordLikes,
        externalKnownInteractors: knownInteractorsCache,
      },
      await knownInteractorsPromise,
      nested,
    )
  }

  private async hydrateExternalKnownInteractors(
    subjects: { uris: Set<AtUriString>; collection: NsidString }[],
    ctx: HydrateCtx,
    cache: ExternalKnownInteractors | undefined,
    hydrationMetrics: ExternalHydrationTracker,
  ): Promise<HydrationState> {
    if (!ctx.viewer || !cache) return {}
    const viewer = ctx.viewer
    const found: ExternalKnownInteractors = new HydrationMap()
    await Promise.all(
      subjects.map(async ({ uris, collection }) => {
        const uncached = [...uris].filter((uri) => !cache.has(uri))
        // @NOTE Reserve unknown outcomes before awaiting, including failures.
        for (const uri of uncached) cache.set(uri, null)
        for (const batch of chunkArray(
          uncached,
          ExternalHydrator.MAX_BACKLINK_COUNT_TARGETS_PER_REQUEST,
        )) {
          try {
            const results = await this.external.getKnownInteractors(
              batch,
              viewer,
              collection,
            )
            if (!results) {
              // TODO: Restore once the dataplane lookup is implemented.
              // hydrationMetrics.partial = true
              continue
            }
            for (const uri of batch) {
              const result = results.get(uri)
              if (
                !result ||
                !Number.isSafeInteger(result.count) ||
                result.count < 0
              ) {
                hydrationMetrics.partial = true
                continue
              }
              found.set(uri, {
                count: result.count,
                actors: dedupeStrs(result.actors)
                  .filter((did) => did !== viewer)
                  .slice(0, 3),
              })
            }
          } catch (err) {
            hydrationMetrics.partial = true
            hydrationLogger.warn(
              { err, collection },
              'failed to hydrate external known interactors',
            )
          }
        }
      }),
    )

    const dids = new Set<DidString>()
    const relationships = new Map<DidString, DidString[]>()
    for (const [uri, result] of found) {
      if (!result) continue
      result.actors.forEach((did) => dids.add(did))
      const owner = uriToDid(uri)
      relationships.set(
        owner,
        dedupeStrs([...(relationships.get(owner) ?? []), ...result.actors]),
      )
    }
    try {
      const [profiles, bidirectionalBlocks] = dids.size
        ? await Promise.all([
            this.hydrateProfilesBasic([...dids], ctx),
            this.hydrateBidirectionalBlocks(relationships, ctx),
          ])
        : [{}, undefined]
      // @NOTE Publish only after profile and block hydration both succeed.
      cache.merge(found)
      return { ...profiles, bidirectionalBlocks }
    } catch (err) {
      hydrationMetrics.partial = true
      hydrationLogger.warn(
        { err },
        'failed to hydrate external known interactor profiles',
      )
      return {}
    }
  }

  // app.bsky.feed.defs#threadViewPost
  // - post
  //   - profile
  //     - list basic
  //   - list
  //     - profile
  //       - list basic
  //   - feedgen
  //     - profile
  //       - list basic
  async hydrateThreadPosts(
    refs: ItemRef[],
    ctx: HydrateCtx,
    options: Pick<HydratePostsOptions, 'knownLikers'> = {},
  ): Promise<HydrationState> {
    const postsState = await this.hydratePosts(refs, ctx, undefined, {
      processDynamicTagsForView: ctx.features.checkGate(
        ctx.features.Gate.ThreadsReplyRankingExplorationEnable,
      )
        ? 'thread'
        : undefined,
      knownLikers: options.knownLikers,
    })

    const threadRefs: ThreadRef[] = []

    if (postsState.posts) {
      for (const [uri, post] of postsState.posts.entries()) {
        if (post) {
          threadRefs.push({
            uri,
            cid: post.cid,
            threadRoot: post.record.reply?.root.uri ?? uri,
          })
        }
      }
    }

    const threadContexts = await this.feed.getThreadContexts(threadRefs)

    return mergeStates(postsState, { threadContexts })
  }

  private async hydrateKnownLikers(
    options: HydrateKnownLikersOptions,
    ctx: HydrateCtx,
  ): Promise<KnownLikersStates | undefined> {
    const { subjectUris } = options
    if (!ctx.viewer || subjectUris.length === 0) return undefined

    // Fail open.
    try {
      const { results } = await this.dataplane.getKnownLikers(
        {
          actorDid: ctx.viewer,
          subjectUris,
          limit: 3,
        },
        { signal: AbortSignal.timeout(100) },
      )
      const knownLikers: KnownLikersStates = new HydrationMap()
      for (const result of results) {
        const subjectUri = result.subjectUri as AtUriString
        const dids = result.dids as DidString[]
        if (result.count > 0) {
          knownLikers.set(subjectUri, {
            count: result.count,
            actors: dids,
          })
        }
      }
      return knownLikers
    } catch (err) {
      hydrationLogger.error({ err }, 'Failed to hydrate known likers')
      events.hydrationFailed({ source: 'known_likers', err })
      return undefined
    }
  }

  // app.bsky.feed.defs#generatorView
  // - feedgen
  //   - profile
  //     - list basic
  async hydrateFeedGens(
    uris: AtUriString[], // @TODO any way to get refs here?
    ctx: HydrateCtx,
  ): Promise<HydrationState> {
    const [feedgens, feedgenAggs, feedgenViewers, profileState, labels] =
      await Promise.all([
        this.feed.getFeedGens(uris, ctx.includeTakedowns),
        this.feed.getFeedGenAggregates(
          uris.map((uri) => ({ uri })),
          ctx.viewer,
        ),
        ctx.viewer
          ? this.feed.getFeedGenViewerStates(uris, ctx.viewer)
          : undefined,
        this.hydrateProfiles(uris.map(didFromUri), ctx),
        this.label.getLabelsForSubjects(uris, ctx.labelers),
      ])
    if (!ctx.includeTakedowns) {
      actionTakedownLabels(uris, feedgens, labels)
    }
    return mergeStates(profileState, {
      feedgens,
      feedgenAggs,
      feedgenViewers,
      labels,
      ctx,
    })
  }

  // app.bsky.graph.defs#starterPackViewBasic
  // - starterpack
  //   - profile
  //     - list basic
  //  - labels
  async hydrateStarterPacksBasic(
    uris: AtUriString[],
    ctx: HydrateCtx,
  ): Promise<HydrationState> {
    const [starterPacks, starterPackAggs, profileState, labels] =
      await Promise.all([
        this.graph.getStarterPacks(uris, ctx.includeTakedowns),
        this.graph.getStarterPackAggregates(uris.map((uri) => ({ uri }))),
        this.hydrateProfiles(uris.map(didFromUri), ctx),
        this.label.getLabelsForSubjects(uris, ctx.labelers),
      ])
    if (!ctx.includeTakedowns) {
      actionTakedownLabels(uris, starterPacks, labels)
    }
    return mergeStates(profileState, {
      starterPacks,
      starterPackAggs,
      labels,
      ctx,
    })
  }

  // app.bsky.graph.defs#starterPackView
  // - starterpack
  //   - profile
  //     - list basic
  //   - feedgen
  //     - profile
  //       - list basic
  //  - list basic
  //  - list item
  //    - profile
  //      - list basic
  //  - labels
  async hydrateStarterPacks(
    uris: AtUriString[],
    ctx: HydrateCtx,
  ): Promise<HydrationState> {
    const starterPackState = await this.hydrateStarterPacksBasic(uris, ctx)
    // gather feed and list uris
    const feedUriSet = new Set<AtUriString>()
    const listUriSet = new Set<AtUriString>()
    starterPackState.starterPacks?.forEach((sp) => {
      sp?.record.feeds?.forEach((feed) => feedUriSet.add(feed.uri))
      if (sp?.record.list) {
        listUriSet.add(sp?.record.list)
      }
    })
    const feedUris = [...feedUriSet]
    const listUris = [...listUriSet]
    // hydrate feeds, lists, and their members
    const [feedGenState, listState, ...listsMembers] = await Promise.all([
      this.hydrateFeedGens(feedUris, ctx),
      this.hydrateLists(listUris, ctx),
      ...listUris.map((uri) =>
        this.dataplane.getListMembers({
          listUri: uri,
          limit: 50,
          viewerDid: ctx.viewer ?? undefined,
        }),
      ),
    ])
    // collect list info
    const listMembersByList = new Map(
      listUris.map((uri, i) => [uri, listsMembers[i]]),
    )
    const listMemberDids = listsMembers.flatMap((lm) =>
      lm.listitems.map((li) => li.did as DidString),
    )
    const listCreatorMemberPairs = [...listMembersByList.entries()].flatMap(
      ([listUri, members]) => {
        const creator = didFromUri(listUri)
        return members.listitems.map((li): RelationshipPair => [
          creator,
          li.did as DidString,
        ])
      },
    )
    const [blocks, listMemberAggs] = await Promise.all([
      this.hydrateBidirectionalBlocks(pairsToMap(listCreatorMemberPairs), ctx),
      // sample top list items per starter pack based on their follows
      this.actor.getProfileAggregates(listMemberDids),
    ])
    const listItemUris: AtUriString[] = []
    uris.forEach((uri) => {
      const sp = starterPackState.starterPacks?.get(uri)
      const agg = starterPackState.starterPackAggs?.get(uri)
      if (!sp?.record.list || !agg) return
      const members = listMembersByList.get(sp.record.list)
      if (!members) return
      const creator = didFromUri(sp.record.list)
      // update aggregation with list items for top 12 most followed members
      agg.listItemSampleUris = [
        ...members.listitems.filter(
          (li) =>
            ctx.viewer === creator ||
            !isBlocked(blocks, [creator, li.did as DidString]),
        ),
      ]
        .sort((li1, li2) => {
          const score1 =
            listMemberAggs.get(li1.did as DidString)?.followers ?? 0
          const score2 =
            listMemberAggs.get(li2.did as DidString)?.followers ?? 0
          return score2 - score1
        })
        .slice(0, 12)
        .map((li) => li.uri as AtUriString)
      listItemUris.push(...agg.listItemSampleUris)
    })
    // hydrate sampled list items
    const listItemState = await this.hydrateListItems(listItemUris, ctx)
    // @NOTE Subject opt-outs come from list membership, not list item records.
    const listItemSubjectOptOuts: ListItemSubjectOptOuts = new HydrationMap()
    listsMembers.forEach((members) => {
      members.listitems.forEach((item) => {
        if (item.subjectOptedOut) {
          listItemSubjectOptOuts.set(item.uri as AtUriString, true)
        }
      })
    })
    return mergeManyStates(
      starterPackState,
      feedGenState,
      listState,
      listItemState,
      { listItemSubjectOptOuts },
    )
  }

  // app.bsky.feed.getLikes#like
  // - like
  //   - profile
  //     - list basic
  async hydrateLikes(
    authorDid: DidString,
    uris: AtUriString[],
    ctx: HydrateCtx,
  ): Promise<HydrationState> {
    const [likes, profileState] = await Promise.all([
      this.feed.getLikes(uris, ctx.includeTakedowns),
      this.hydrateProfiles(uris.map(didFromUri), ctx),
    ])

    const pairs: RelationshipPair[] = []
    for (const [uri, like] of likes) {
      if (like) {
        pairs.push([authorDid, didFromUri(uri)])
      }
    }
    const blocks = await this.hydrateBidirectionalBlocks(pairsToMap(pairs), ctx)
    const likeBlocks = new HydrationMap<AtUriString, LikeBlock>()
    for (const [uri, like] of likes) {
      if (like) {
        likeBlocks.set(uri, isBlocked(blocks, [authorDid, didFromUri(uri)]))
      } else {
        likeBlocks.set(uri, null)
      }
    }

    return mergeStates(profileState, { likes, likeBlocks, ctx })
  }

  // app.bsky.feed.getRepostedBy#repostedBy
  // - repost
  //   - profile
  //     - list basic
  async hydrateReposts(uris: AtUriString[], ctx: HydrateCtx) {
    const [reposts, profileState] = await Promise.all([
      this.feed.getReposts(uris, ctx.includeTakedowns),
      this.hydrateProfiles(uris.map(didFromUri), ctx),
    ])
    return mergeStates(profileState, { reposts, ctx })
  }

  // app.bsky.notification.listNotifications#notification
  // - notification
  //   - profile
  //     - list basic
  async hydrateNotifications(
    notifs: Notification[],
    ctx: HydrateCtx,
  ): Promise<HydrationState> {
    const uris = notifs.map((notif) => notif.uri as AtUriString)
    const collections = urisByCollection(uris)
    const postUris = collections.get(app.bsky.feed.post.$type) ?? []
    const likeUris = collections.get(app.bsky.feed.like.$type) ?? []
    const repostUris = collections.get(app.bsky.feed.repost.$type) ?? []
    const followUris = collections.get(app.bsky.graph.follow.$type) ?? []
    const verificationUris =
      collections.get(app.bsky.graph.verification.$type) ?? []
    const [
      posts,
      likes,
      reposts,
      follows,
      verifications,
      labels,
      profileState,
    ] = await Promise.all([
      this.feed.getPosts(postUris), // reason: mention, reply, quote
      this.feed.getLikes(likeUris), // reason: like
      this.feed.getReposts(repostUris), // reason: repost
      this.graph.getFollows(followUris), // reason: follow
      this.graph.getVerifications(verificationUris), // reason: verified
      this.label.getLabelsForSubjects(uris, ctx.labelers),
      this.hydrateProfiles(uris.map(didFromUri), ctx),
    ])
    const viewerRootPostUris = new Set<AtUriString>()
    for (const notif of notifs) {
      if (notif.reason === NOTIFICATION_REASON.REPLY) {
        const post = posts.get(notif.uri as AtUriString)
        if (post) {
          const rootUri = post.record.reply?.root.uri
          if (rootUri && didFromUri(rootUri) === ctx.viewer) {
            viewerRootPostUris.add(rootUri)
          }
        }
      }
    }
    const starterPackUris = new Set<AtUriString>()
    for (const notif of notifs) {
      // Skip other notification types; this loop collects starter-pack attribution for follows and follow-backs.
      if (
        notif.reason !== NOTIFICATION_REASON.FOLLOW &&
        notif.reason !== NOTIFICATION_REASON.FOLLOW_BACK
      ) {
        continue
      }
      const starterPackUri = getStarterPackUriFromNotification(
        notif.reasonSubject,
      )
      if (starterPackUri) starterPackUris.add(starterPackUri)
    }
    const [threadgates, starterPackState] = await Promise.all([
      this.feed.getThreadgatesForPosts([...viewerRootPostUris.values()]),
      starterPackUris.size
        ? this.hydrateStarterPacksBasic([...starterPackUris], ctx)
        : {},
    ])
    actionTakedownLabels(postUris, posts, labels)
    return mergeManyStates(profileState, starterPackState, {
      posts,
      likes,
      reposts,
      follows,
      verifications,
      labels,
      threadgates,
      ctx,
    })
  }

  async hydrateGroupedNotifications(
    notifs: RawNotification[],
    ctx: HydrateCtx,
    opts?: { knownFollowersDids?: DidString[] },
  ): Promise<HydrationState> {
    if (!notifs.length) return { ctx }
    const notificationUris = dedupeStrs(notifs.map((notif) => notif.uri))
    const authorDids = dedupeStrs(notificationUris.map(didFromUri))

    const collections = urisByCollection(notificationUris)
    const notificationPostUris = collections.get(app.bsky.feed.post.$type) ?? []
    const likeUris = collections.get(app.bsky.feed.like.$type) ?? []
    const followUris = collections.get(app.bsky.graph.follow.$type) ?? []
    const repostUris = new Set(collections.get(app.bsky.feed.repost.$type))
    const postUris = new Set(notificationPostUris)
    const feedGenUris = new Set<AtUriString>()
    const starterPackUris = new Set<AtUriString>()

    for (const notif of notifs) {
      switch (notif.reason) {
        case NOTIFICATION_REASON.LIKE_VIA_REPOST:
        case NOTIFICATION_REASON.REPOST_VIA_REPOST:
          repostUris.add(notif.reasonSubject)
          break
        case NOTIFICATION_REASON.LIKE: {
          const subjectUri = notif.reasonSubject
          if (
            new AtUri(subjectUri).collection === app.bsky.feed.generator.$type
          ) {
            feedGenUris.add(subjectUri)
          } else {
            postUris.add(subjectUri)
          }
          break
        }
        case NOTIFICATION_REASON.REPOST:
          postUris.add(notif.reasonSubject)
          break
        case NOTIFICATION_REASON.STARTERPACK_JOINED:
          starterPackUris.add(notif.reasonSubject)
          break
        case NOTIFICATION_REASON.FOLLOW:
        case NOTIFICATION_REASON.FOLLOW_BACK: {
          const starterPackUri = getStarterPackUriFromNotification(
            notif.reasonSubject,
          )
          if (starterPackUri) starterPackUris.add(starterPackUri)
          break
        }
      }
    }
    const [posts, likes, reposts, follows, labels, profileState] =
      await Promise.all([
        this.feed.getPosts(notificationPostUris, ctx.includeTakedowns),
        this.feed.getLikes(likeUris, ctx.includeTakedowns),
        this.feed.getReposts([...repostUris], ctx.includeTakedowns),
        this.graph.getFollows(followUris, ctx.includeTakedowns),
        this.label.getLabelsForSubjects(
          // Fetch labels for likes and follows here; profile and post hydration fetch their own labels.
          [...likeUris, ...followUris],
          ctx.labelers,
        ),
        // Hydrate known followers only for the subset selected by the endpoint.
        this.hydrateProfilesBasic(authorDids, ctx, {
          knownFollowersDids: opts?.knownFollowersDids,
        }),
      ])

    reposts.forEach((repost) => {
      if (repost) postUris.add(repost.record.subject.uri)
    })
    posts.forEach((post) => {
      const parentUri = post?.record.reply?.parent.uri
      if (parentUri) postUris.add(parentUri)
    })
    const [postState, feedGenState, starterPackState] = await Promise.all([
      this.hydratePosts(
        [...postUris]
          .filter(
            (uri) => new AtUri(uri).collection === app.bsky.feed.post.$type,
          )
          .map((uri) => ({ uri })),
        ctx,
        { posts },
        { skipReplyBlocks: true },
      ),
      this.hydrateFeedGens([...feedGenUris], ctx),
      this.hydrateStarterPacksBasic([...starterPackUris], ctx),
    ])
    return mergeManyStates(
      profileState,
      postState,
      feedGenState,
      starterPackState,
      { likes, reposts, follows, labels, ctx },
    )
  }

  async hydrateBookmarks(
    bookmarkInfos: BookmarkInfo[],
    ctx: HydrateCtx,
  ): Promise<HydrationState> {
    const viewer = ctx.viewer
    if (!viewer) return {}
    const bookmarksRes = await this.dataplane.getBookmarksByActorAndSubjects({
      actorDid: viewer,
      uris: bookmarkInfos.map((b) => b.subject),
    })

    type BookmarkWithRef = BookmarkLex & { ref: RecordRef }
    const bookmarks: BookmarkWithRef[] = bookmarksRes.bookmarks.filter(
      (bookmark): bookmark is BookmarkWithRef => !!bookmark.ref?.key,
    )

    // mapping DID -> stash key -> bookmark
    const bookmarksMap = new HydrationMap<
      DidString,
      HydrationMap<string, Bookmark>
    >()

    bookmarksMap.set(
      viewer,
      new HydrationMap(
        bookmarks.map((bookmark) => [
          bookmark.ref.key,
          {
            ref: bookmark.ref,
            subjectUri: bookmark.subjectUri,
            subjectCid: bookmark.subjectCid,
            indexedAt: parseDate(bookmark.indexedAt),
          },
        ]),
      ),
    )

    // @NOTE: The `createBookmark` endpoint limits bookmarks to be of posts,
    // so we can assume currently all subjects are posts.
    const postsState = await this.hydratePosts(
      bookmarks.map((bookmark) => ({
        uri: bookmark.subjectUri as AtUriString,
      })),
      ctx,
    )

    return mergeStates(postsState, { bookmarks: bookmarksMap })
  }

  // provides partial hydration state within getFollows / getFollowers, mainly for applying rules
  async hydrateFollows(
    uris: AtUriString[],
    ctx: HydrateCtx,
  ): Promise<HydrationState> {
    const follows = await this.graph.getFollows(uris)
    const pairs: RelationshipPair[] = []
    for (const [uri, follow] of follows) {
      if (follow) {
        pairs.push([didFromUri(uri), follow.record.subject])
      }
    }
    const blocks = await this.hydrateBidirectionalBlocks(pairsToMap(pairs), ctx)
    const followBlocks: FollowBlocks = new HydrationMap()
    for (const [uri, follow] of follows) {
      if (follow) {
        followBlocks.set(
          uri,
          isBlocked(blocks, [didFromUri(uri), follow.record.subject]),
        )
      } else {
        followBlocks.set(uri, null)
      }
    }
    return { follows, followBlocks }
  }

  async hydrateBidirectionalBlocks(
    didMap: Map<DidString, DidString[]>, // DID -> DID[]
    ctx: HydrateCtx,
  ): Promise<BidirectionalBlocks> {
    const pairs: RelationshipPair[] = []
    for (const [source, targets] of didMap) {
      for (const target of targets) {
        pairs.push([source, target])
      }
    }

    const blocks = await this.graph.getBidirectionalBlocks(pairs)
    const listUrisSet = new Set<AtUriString>()
    for (const [source, targets] of didMap) {
      for (const target of targets) {
        const block = blocks.get(source, target)
        if (block?.blockListUri) {
          listUrisSet.add(block.blockListUri)
        }
      }
    }
    const listUris = [...listUrisSet]

    // if a list no longer exists or is not a mod list, then remove from block entry
    const listState = await this.hydrateListsBasic(listUris, ctx)
    for (const [source, targets] of didMap) {
      for (const target of targets) {
        const block = blocks.get(source, target)
        if (!isModList(block?.blockListUri, listState)) {
          delete block?.blockListUri
        }
      }
    }

    const result: BidirectionalBlocks = new HydrationMap()

    for (const [source, targets] of didMap) {
      const didBlocks = new HydrationMap<DidString, boolean>()
      for (const target of targets) {
        const block = blocks.get(source, target)

        // If a list no longer exists or is not a mod list, then remove from block entry.
        // isModList confirms the list exists in listState, which ensures it wasn't taken down.
        if (!isModList(block?.blockListUri, listState)) {
          delete block?.blockListUri
        }

        const blockEntry: BlockEntry = {
          blockUri: block?.blockUri,
          blockListUri:
            block?.blockListUri &&
            listState.actors?.get(uriToDid(block.blockListUri))
              ? block.blockListUri
              : undefined,
        }

        didBlocks.set(
          target,
          !!blockEntry.blockUri || !!blockEntry.blockListUri,
        )
      }
      result.set(source, didBlocks)
    }

    return result
  }

  // app.bsky.labeler.def#labelerViewDetailed
  // - labeler
  //   - profile
  //     - list basic
  async hydrateLabelers(
    dids: DidString[],
    ctx: HydrateCtx,
  ): Promise<HydrationState> {
    const [labelers, labelerAggs, labelerViewers, profileState] =
      await Promise.all([
        this.label.getLabelers(dids, ctx.includeTakedowns),
        this.label.getLabelerAggregates(dids, ctx.viewer),
        ctx.viewer
          ? this.label.getLabelerViewerStates(dids, ctx.viewer)
          : undefined,
        this.hydrateProfiles(dids, ctx),
      ])
    actionTakedownLabels(dids, labelers, profileState.labels ?? new Labels())
    return mergeStates(profileState, {
      labelers,
      labelerAggs,
      labelerViewers,
      ctx,
    })
  }

  // ad-hoc record hydration
  // in com.atproto.repo.getRecord
  async getRecord(uri: AtUriString, includeTakedowns = false) {
    const parsed = new AtUri(uri)
    const collection = parsed.collection
    if (collection === app.bsky.feed.post.$type) {
      return (
        (await this.feed.getPosts([uri], includeTakedowns)).get(uri) ??
        undefined
      )
    } else if (collection === app.bsky.feed.repost.$type) {
      return (
        (await this.feed.getReposts([uri], includeTakedowns)).get(uri) ??
        undefined
      )
    } else if (collection === app.bsky.feed.like.$type) {
      return (
        (await this.feed.getLikes([uri], includeTakedowns)).get(uri) ??
        undefined
      )
    } else if (collection === app.bsky.graph.follow.$type) {
      return (
        (await this.graph.getFollows([uri], includeTakedowns)).get(uri) ??
        undefined
      )
    } else if (collection === app.bsky.graph.list.$type) {
      return (
        (await this.graph.getLists([uri], includeTakedowns)).get(uri) ??
        undefined
      )
    } else if (collection === app.bsky.graph.listitem.$type) {
      return (
        (await this.graph.getListItems([uri], includeTakedowns)).get(uri) ??
        undefined
      )
    } else if (collection === app.bsky.graph.block.$type) {
      return (
        (await this.graph.getBlocks([uri], includeTakedowns)).get(uri) ??
        undefined
      )
    } else if (collection === app.bsky.graph.starterpack.$type) {
      return (
        (await this.graph.getStarterPacks([uri], includeTakedowns)).get(uri) ??
        undefined
      )
    } else if (collection === app.bsky.feed.generator.$type) {
      return (
        (await this.feed.getFeedGens([uri], includeTakedowns)).get(uri) ??
        undefined
      )
    } else if (collection === app.bsky.feed.threadgate.$type) {
      return (
        (await this.feed.getThreadgateRecords([uri], includeTakedowns)).get(
          uri,
        ) ?? undefined
      )
    } else if (collection === app.bsky.feed.postgate.$type) {
      return (
        (await this.feed.getPostgateRecords([uri], includeTakedowns)).get(
          uri,
        ) ?? undefined
      )
    } else if (collection === app.bsky.labeler.service.$type) {
      if (parsed.rkey !== 'self') return
      const { did } = parsed
      return (
        (await this.label.getLabelers([did], includeTakedowns)).get(did) ??
        undefined
      )
    } else if (collection === chat.bsky.actor.declaration.$type) {
      if (parsed.rkey !== 'self') return
      return (
        (await this.actor.getChatDeclarations([uri], includeTakedowns)).get(
          uri,
        ) ?? undefined
      )
    } else if (collection === com.germnetwork.declaration.$type) {
      if (parsed.rkey !== 'self') return
      return (
        (await this.actor.getGermDeclarations([uri], includeTakedowns)).get(
          uri,
        ) ?? undefined
      )
    } else if (collection === app.bsky.actor.link.$type) {
      return (
        (await this.actor.getProfileLinks([uri], includeTakedowns)).get(uri) ??
        undefined
      )
    } else if (collection === app.bsky.notification.declaration.$type) {
      if (parsed.rkey !== 'self') return
      return (
        (
          await this.actor.getNotificationDeclarations([uri], includeTakedowns)
        ).get(uri) ?? undefined
      )
    } else if (collection === app.bsky.actor.status.$type) {
      if (parsed.rkey !== 'self') return
      return (
        (await this.actor.getStatus([uri], includeTakedowns)).get(uri) ??
        undefined
      )
    } else if (collection === app.bsky.actor.profile.$type) {
      const did = parsed.did
      const actor = (
        await this.actor.getActors([did], { includeTakedowns })
      ).get(did)
      if (!actor?.profile || !actor?.profileCid) return undefined
      const recordInfo: RecordInfo<ProfileRecord> = {
        record: actor.profile,
        cid: actor.profileCid,
        sortedAt: actor.sortedAt ?? new Date(0), // @NOTE will be present since profile record is present
        indexedAt: actor.indexedAt ?? new Date(0), // @NOTE will be present since profile record is present
        takedownRef: actor.profileTakedownRef,
      }

      return recordInfo
    }
  }

  async createContext<
    V extends Omit<HydrateCtxVals, 'features'> & {
      features?: ScopedFeatureGatesClient
    },
  >(vals: V): Promise<HydrateCtx & { viewer: V['viewer'] }> {
    // ensures we're only apply labelers that exist and are not taken down
    const labelers = vals.labelers.dids
    const nonServiceLabelers = labelers.filter(
      (did) => !this.serviceLabelers.has(did),
    )
    const labelerActors = await this.actor.getActors(nonServiceLabelers, {
      includeTakedowns: vals.includeTakedowns,
    })
    const availableDids = labelers.filter(
      (did) => this.serviceLabelers.has(did) || !!labelerActors.get(did),
    )
    const availableLabelers = {
      dids: availableDids,
      redact: vals.labelers.redact,
    }
    const includeDebugField =
      !!vals.viewer && this.config.debugFieldAllowedDids.has(vals.viewer)
    return new HydrateCtx({
      labelers: availableLabelers,
      viewer: vals.viewer,
      includeTakedowns: vals.includeTakedowns,
      include3pBlocks: vals.include3pBlocks,
      skipViewerBlocks: vals.skipViewerBlocks,
      includeDebugField,
      // create default anonymous scope
      features: vals.features || this.config.featureGatesClient.scope({}),
      xrpcEndpoint: vals.xrpcEndpoint,
    })
  }

  async resolveUri(uriStr: AtUriString): Promise<AtUriString> {
    const uri = new AtUri(uriStr)
    const [did] = await this.actor.getDids([uri.host])
    if (!did) return uriStr
    uri.hostname = did
    return uri.toString()
  }
}

const listUrisFromProfileViewer = (
  item: ProfileViewerState | null,
): AtUriString[] => {
  const listUris: AtUriString[] = []
  if (item?.mutedByList) {
    listUris.push(item.mutedByList)
  }
  if (item?.blockingByList) {
    listUris.push(item.blockingByList)
  }
  // blocked-by list does not appear in views, but will be used to evaluate the existence of a block between users.
  if (item?.blockedByList) {
    listUris.push(item.blockedByList)
  }
  return listUris
}

const removeNonModListsFromProfileViewer = (
  item: ProfileViewerState | null,
  state: HydrationState,
) => {
  if (!isModList(item?.mutedByList, state)) {
    delete item?.mutedByList
  }
  if (!isModList(item?.blockingByList, state)) {
    delete item?.blockingByList
  }
  if (!isModList(item?.blockedByList, state)) {
    delete item?.blockedByList
  }
}

const isModList = (
  listUri: AtUriString | undefined,
  state: HydrationState,
): boolean => {
  if (!listUri) return false
  const list = state.lists?.get(listUri)
  return list?.record.purpose === 'app.bsky.graph.defs#modlist'
}

const labelSubjectsForDid = (dids: DidString[]) => {
  return [
    ...dids,
    ...dids.map((did) => atUri(did, app.bsky.actor.profile)),
    ...dids.map((did) => atUri(did, app.bsky.actor.status)),
  ]
}

const rootUrisFromPosts = (posts: Posts): AtUriString[] => {
  const uris: AtUriString[] = []
  for (const item of posts.values()) {
    const rootUri = item && rootUriFromPost(item)
    if (rootUri) {
      uris.push(rootUri)
    }
  }
  return uris
}

const rootUriFromPost = (post: Post): AtUriString | undefined => {
  return post.record.reply?.root.uri
}

const nestedRecordUrisFromPosts = (
  posts: Posts,
  fromUris?: AtUriString[],
): AtUriString[] => {
  const uris: AtUriString[] = []
  const postUris = fromUris ?? posts.keys()
  for (const uri of postUris) {
    const item = posts.get(uri)
    const nested = item && nestedRecordUri(item.record)
    if (nested) uris.push(nested)
  }
  return uris
}

// @NOTE Without both authors we cannot check reply blocks or the thread gate.
function hasUsableReplyRefs(post: Post): boolean {
  const { reply } = post.record
  return (
    !reply ||
    (hasPublicDidAuthority(reply.root.uri) &&
      hasPublicDidAuthority(reply.parent.uri))
  )
}

function nestedRecordUri({ embed }: Post['record']): AtUriString | undefined {
  if (!embed) return
  const uri = isRecordEmbedType(embed)
    ? embed.record.uri
    : isRecordWithMediaType(embed)
      ? embed.record.record.uri
      : undefined
  return uri && hasPublicDidAuthority(uri) ? uri : undefined
}

const getListUrisFromThreadgates = (gates: Threadgates): AtUriString[] => {
  const uris: AtUriString[] = []
  for (const gate of gates.values()) {
    const listRules = gate?.record.allow?.filter(isListRuleType) ?? []
    for (const rule of listRules) {
      if (hasPublicDidAuthority(rule.list)) uris.push(rule.list)
    }
  }
  return uris
}

const isBlocked = (blocks: BidirectionalBlocks, [a, b]: RelationshipPair) => {
  return blocks.get(a)?.get(b) ?? false
}

const pairsToMap = <K extends string>(pairs: [a: K, b: K][]): Map<K, K[]> => {
  const map = new Map<K, K[]>()
  for (const [a, b] of pairs) {
    const list = map.get(a)
    if (list) list.push(b)
    else map.set(a, [b])
  }
  return map
}

/**
 * The link records a profile points to, in order. Only the first
 * MAX_PROFILE_LINKS are shown, and only links in the profile's own repo count.
 */
export const profileLinkUris = (
  dids: DidString[],
  actors: Actors | undefined,
): AtUriString[] => {
  const uris: AtUriString[] = []
  for (const did of dids) {
    const refs = actors?.get(did)?.profile?.links ?? []
    for (const ref of refs.slice(0, MAX_PROFILE_LINKS)) {
      const parsed = new AtUri(ref.uri)
      if (
        parsed.host === did &&
        parsed.collection === app.bsky.actor.link.$type
      ) {
        uris.push(ref.uri)
      }
    }
  }
  return dedupeStrs(uris)
}

export const mergeStates = (
  stateA: HydrationState,
  stateB: HydrationState,
): HydrationState => {
  assert(
    !stateA.ctx?.viewer ||
      !stateB.ctx?.viewer ||
      stateA.ctx?.viewer === stateB.ctx?.viewer,
    'incompatible viewers',
  )
  return {
    ctx: stateA.ctx ?? stateB.ctx,
    actors: mergeMaps(stateA.actors, stateB.actors),
    profileAggs: mergeMaps(stateA.profileAggs, stateB.profileAggs),
    profileViewers: mergeMaps(stateA.profileViewers, stateB.profileViewers),
    posts: mergeMaps(stateA.posts, stateB.posts),
    postAggs: mergeMaps(stateA.postAggs, stateB.postAggs),
    postViewCounts: mergeMaps(stateA.postViewCounts, stateB.postViewCounts),
    postViewers: mergeMaps(stateA.postViewers, stateB.postViewers),
    threadContexts: mergeMaps(stateA.threadContexts, stateB.threadContexts),
    postBlocks: mergeMaps(stateA.postBlocks, stateB.postBlocks),
    reposts: mergeMaps(stateA.reposts, stateB.reposts),
    follows: mergeMaps(stateA.follows, stateB.follows),
    followBlocks: mergeMaps(stateA.followBlocks, stateB.followBlocks),
    threadgates: mergeMaps(stateA.threadgates, stateB.threadgates),
    postgates: mergeMaps(stateA.postgates, stateB.postgates),
    lists: mergeMaps(stateA.lists, stateB.lists),
    listAggs: mergeMaps(stateA.listAggs, stateB.listAggs),
    listMemberships: mergeNestedMaps(
      stateA.listMemberships,
      stateB.listMemberships,
    ),
    listViewers: mergeMaps(stateA.listViewers, stateB.listViewers),
    listItems: mergeMaps(stateA.listItems, stateB.listItems),
    listItemSubjectOptOuts: mergeMaps(
      stateA.listItemSubjectOptOuts,
      stateB.listItemSubjectOptOuts,
    ),
    likes: mergeMaps(stateA.likes, stateB.likes),
    likeBlocks: mergeMaps(stateA.likeBlocks, stateB.likeBlocks),
    labels: mergeMaps(stateA.labels, stateB.labels),
    feedgens: mergeMaps(stateA.feedgens, stateB.feedgens),
    feedgenAggs: mergeMaps(stateA.feedgenAggs, stateB.feedgenAggs),
    feedgenViewers: mergeMaps(stateA.feedgenViewers, stateB.feedgenViewers),
    starterPacks: mergeMaps(stateA.starterPacks, stateB.starterPacks),
    starterPackAggs: mergeMaps(stateA.starterPackAggs, stateB.starterPackAggs),
    profileLinks: mergeMaps(stateA.profileLinks, stateB.profileLinks),
    labelers: mergeMaps(stateA.labelers, stateB.labelers),
    labelerAggs: mergeMaps(stateA.labelerAggs, stateB.labelerAggs),
    labelerViewers: mergeMaps(stateA.labelerViewers, stateB.labelerViewers),
    knownFollowers: mergeMaps(stateA.knownFollowers, stateB.knownFollowers),
    knownLikers: mergeMaps(stateA.knownLikers, stateB.knownLikers),
    activitySubscriptions: mergeMaps(
      stateA.activitySubscriptions,
      stateB.activitySubscriptions,
    ),
    bidirectionalBlocks: mergeNestedMaps(
      stateA.bidirectionalBlocks,
      stateB.bidirectionalBlocks,
    ),
    verifications: mergeMaps(stateA.verifications, stateB.verifications),
    bookmarks: mergeNestedMaps(stateA.bookmarks, stateB.bookmarks),
    externalRecords: mergeMaps(stateA.externalRecords, stateB.externalRecords),
    externalRecordsByRef: mergeMaps(
      stateA.externalRecordsByRef,
      stateB.externalRecordsByRef,
    ),
    externalRecordBacklinks: mergeMaps(
      stateA.externalRecordBacklinks,
      stateB.externalRecordBacklinks,
    ),
    externalRecordBacklinkCounts: mergeMaps(
      stateA.externalRecordBacklinkCounts,
      stateB.externalRecordBacklinkCounts,
    ),
    externalKnownInteractors: mergeMaps(
      stateA.externalKnownInteractors,
      stateB.externalKnownInteractors,
    ),
    externalRecordLikes: mergeMaps(
      stateA.externalRecordLikes,
      stateB.externalRecordLikes,
    ),
    externalPublicationSubscriptions: mergeMaps(
      stateA.externalPublicationSubscriptions,
      stateB.externalPublicationSubscriptions,
    ),
    webpageAssociations: mergeMaps(
      stateA.webpageAssociations,
      stateB.webpageAssociations,
    ),
  }
}

export const mergeManyStates = (...states: HydrationState[]) => {
  return states.reduce(mergeStates, {} as HydrationState)
}

const actionTakedownLabels = (
  keys: UriString[],
  hydrationMap: HydrationMap<UriString, unknown>,
  labels: Labels,
) => {
  for (const key of keys) {
    if (labels.get(key)?.isTakendown) {
      hydrationMap.set(key, null)
    }
  }
}

const uriToRef = (uri: AtUriString): ItemRef => {
  return { uri }
}

/**
 * Drop refs whose lookup key is already in `seenRecordKeys`, and mark the rest
 * synchronously so concurrent work in the traversal cannot schedule them again.
 * Latest (bare URI) and exact (`uri@cid`) keys are distinct identities in the
 * shared set: neither implies nor suppresses the other, or another version.
 */
const takeUnseenRefs = (
  refs: ItemRef[],
  seenRecordKeys: Set<string>,
): ItemRef[] =>
  refs.filter((ref) => {
    const key = genericRecordKey(ref)
    if (seenRecordKeys.has(key)) return false
    seenRecordKeys.add(key)
    return true
  })

const isExactRef = (ref: ItemRef): ref is Required<ItemRef> =>
  ref.cid !== undefined
