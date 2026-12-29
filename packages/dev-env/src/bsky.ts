import type { AddressInfo } from 'node:net'
import { Client as PlcClient } from '@did-plc/lib'
import { AtpAgent } from '@atproto/api'
import * as bsky from '@atproto/bsky'
import { SECOND } from '@atproto/common-web'
import { Secp256k1Keypair } from '@atproto/crypto'
import { Client } from '@atproto/lex-client'
import type { UriString } from '@atproto/lex-schema'
import type { DidString } from '@atproto/syntax'
import { ADMIN_PASSWORD, EXAMPLE_LABELER } from './const.js'
import { SetupStack, disposableStack } from './setup-stack.js'
import type { BskyConfig } from './types.js'
export * from '@atproto/bsky'

export class TestBsky implements AsyncDisposable {
  readonly #stack = new AsyncDisposableStack()
  #sub?: bsky.RepoSubscription
  #modEventSub?: bsky.ModerationEventSubscription
  #labelSub?: bsky.LabelSubscription

  constructor(
    public url: UriString,
    public port: number,
    public db: bsky.Database,
    public server: bsky.BskyAppView,
    public dataplane: bsky.DataPlaneServer,
    public bsyncSub: bsky.BsyncSubscription,
    public serverDid: DidString,
    disposable?: AsyncDisposable,
  ) {
    this.#stack.use(
      disposable ??
        disposableStack((stack) => {
          stack.defer(() => db.close())
          stack.use(dataplane)
          stack.defer(() => bsyncSub.destroy())
          stack.use(server)
        }),
    )
  }

  static async create(cfg: BskyConfig): Promise<TestBsky> {
    const serviceKeypair = cfg.privateKey
      ? await Secp256k1Keypair.import(cfg.privateKey)
      : await Secp256k1Keypair.create()
    const plcClient = new PlcClient(cfg.plcUrl)

    // @NOTE The config names the DID, so it is created before the server
    // listens, and its endpoints are set once it does. A given port is in the
    // genesis op, so that a static key keeps a static DID (see `bin.ts`).
    const serverDid = (await plcClient.createDid({
      signingKey: serviceKeypair.did(),
      rotationKeys: [serviceKeypair.did()],
      handle: 'bsky.test',
      pds: cfg.port
        ? `http://localhost:${cfg.port}`
        : 'https://appview.invalid',
      signer: serviceKeypair,
    })) as DidString

    await using stack = new SetupStack()

    // shared across server, ingester, and indexer in order to share pool, avoid too many pg connections.
    const db = new bsky.Database({
      url: cfg.dbPostgresUrl,
      schema: cfg.dbPostgresSchema,
      poolSize: 10,
    })
    stack.defer(() => db.close())

    const dataplane = await bsky.DataPlaneServer.create(
      db,
      0, // A port the OS picks
      cfg.plcUrl,
      // The PDSes and did:web hosts of the dev env run on localhost
      globalThis.fetch,
    )
    stack.use(dataplane)
    const { port: dataplanePort } = dataplane.server.address() as AddressInfo

    const config = new bsky.ServerConfig({
      version: 'unknown',
      // A port the OS picks, unless one is given
      port: 0,
      didPlcUrl: cfg.plcUrl,
      publicUrl: 'https://bsky.public.url',
      serverDid,
      alternateAudienceDids: [],
      dataplaneUrls: [`http://localhost:${dataplanePort}`],
      dataplaneHttpVersion: '1.1',
      bsyncHttpVersion: '1.1',
      bsyncApiKey: 'bsync-api-key',
      modServiceDid: cfg.modServiceDid ?? 'did:example:invalidMod',
      labelsFromIssuerDids: [EXAMPLE_LABELER],
      bigThreadUris: new Set(),
      maxThreadParents: cfg.maxThreadParents ?? 50,
      disableSsrfProtection: true,
      searchTagsHide: new Set(),
      searchTagsHideAll: new Set(),
      threadTagsBumpDown: new Set(),
      threadTagsHide: new Set(),
      visibilityTagHide: '',
      visibilityTagRankPrefix: '',
      debugFieldAllowedDids: new Set(),
      draftsLimit: 500,
      feedGenSkeletonTimeout: 5 * SECOND,
      ...cfg,
      notificationsV2MinRawLimit: cfg.notificationsV2MinRawLimit ?? 300,
      notificationsV2MaxRawItems: cfg.notificationsV2MaxRawItems ?? 3000,
      notificationsV2MaxFetches: cfg.notificationsV2MaxFetches ?? 3,
      notificationsV2MaxGroupItemsWithRelatedViews:
        cfg.notificationsV2MaxGroupItemsWithRelatedViews ?? 10,
      bskyFeedgenDids: cfg.bskyFeedgenDids ?? new Set(),
      etcdHosts: [],
    })

    // Separate migration db in case migration changes some connection state that we need in the tests, e.g. "alter database ... set ..."
    {
      // @NOTE closed when this block exits, whether migrating succeeded or not
      await using migrationStack = new SetupStack()
      const migrationDb = new bsky.Database({
        url: cfg.dbPostgresUrl,
        schema: cfg.dbPostgresSchema,
      })
      migrationStack.defer(() => migrationDb.close())
      if (cfg.migration) {
        await migrationDb.migrateToOrThrow(cfg.migration)
      } else {
        await migrationDb.migrateToLatestOrThrow()
      }
    }

    const bsyncSub = new bsky.BsyncSubscription({
      config,
      db,
    })
    stack.defer(() => bsyncSub.destroy())

    // api server, registered last so that it is the first to stop
    const server = bsky.BskyAppView.create({
      config,
      signingKey: serviceKeypair,
    })
    stack.use(server)

    const httpServer = await server.start()
    const { port } = httpServer.address() as AddressInfo
    const url: UriString = `http://localhost:${port}`

    await plcClient.updateData(serverDid, serviceKeypair, (x) => {
      x.services['atproto_pds'] = {
        type: 'AtprotoPersonalDataServer',
        endpoint: url,
      }
      x.services['bsky_notif'] = {
        type: 'BskyNotificationService',
        endpoint: url,
      }
      x.services['bsky_appview'] = {
        type: 'BskyAppView',
        endpoint: url,
      }
      return x
    })

    bsyncSub.start()

    return new TestBsky(
      url,
      port,
      db,
      server,
      dataplane,
      bsyncSub,
      serverDid,
      stack.move(),
    )
  }

  /**
   * The subscription that {@link subscribeRepos} started.
   */
  get sub(): bsky.RepoSubscription {
    if (!this.#sub) throw new Error('Not subscribed: call subscribeRepos()')
    return this.#sub
  }

  /**
   * Indexes the repos of the firehose at `service` (e.g. `ws://` + a PDS's
   * host), as the AppView does those of the network it subscribes to.
   */
  subscribeRepos(service: string): bsky.RepoSubscription {
    if (this.#sub) throw new Error('Already subscribed')
    const sub = new bsky.RepoSubscription({
      service,
      db: this.db,
      idResolver: this.dataplane.idResolver,
      // @NOTE After each commit the indexer recounts the counts it touched
      // (likes, reposts, replies, posts, follows) in a background task, with
      // one `INSERT … VALUES ((SELECT count(*) …)) ON CONFLICT DO UPDATE` whose
      // count is read from the statement's start snapshot. Two concurrent
      // recounts of the same row, for writes from different DIDs or the same
      // one, can leave the stale count (e.g. replyCount 1 with two replies).
      // Each recount is queued after its commit, so running them one at a time
      // makes the last recount of a row see every write, in every seed and
      // test. The real fix belongs in the indexer (`updateAggregates`).
      backgroundConcurrency: 1,
    })
    // @NOTE Closed first: before the server, and the database it indexes into
    this.#stack.use(sub)
    this.#sub = sub
    void sub.start()
    return sub
  }

  /**
   * The subscription that {@link subscribeModerationEvents} started.
   */
  get modEventSub(): bsky.ModerationEventSubscription {
    if (!this.#modEventSub) {
      throw new Error('Not subscribed: call subscribeModerationEvents()')
    }
    return this.#modEventSub
  }

  /**
   * Applies the takedowns of the Ozone at `ozoneUrl`, as the AppView's
   * dataplane does those of its moderation service.
   */
  subscribeModerationEvents(
    ozoneUrl: string,
  ): bsky.ModerationEventSubscription {
    if (this.#modEventSub) throw new Error('Already subscribed')
    const sub = new bsky.ModerationEventSubscription({
      ozoneUrl,
      ozoneAdminPassword: ADMIN_PASSWORD,
      dataplane: this.ctx.dataplane,
    })
    // @NOTE Closed before the dataplane it writes through
    this.#stack.use(sub)
    this.#modEventSub = sub
    sub.start()
    return sub
  }

  /**
   * The subscription that {@link subscribeLabels} started.
   */
  get labelSub(): bsky.LabelSubscription {
    if (!this.#labelSub)
      throw new Error('Not subscribed: call subscribeLabels()')
    return this.#labelSub
  }

  /**
   * Stores the labels of every labeler that the AppView indexed, as its
   * dataplane does.
   */
  subscribeLabels(): bsky.LabelSubscription {
    if (this.#labelSub) throw new Error('Already subscribed')
    const sub = new bsky.LabelSubscription({
      db: this.db,
      idResolver: this.dataplane.idResolver,
    })
    // @NOTE Closed before the database it writes to
    this.#stack.use(sub)
    this.#labelSub = sub
    sub.start()
    return sub
  }

  get ctx(): bsky.AppContext {
    return this.server.ctx
  }

  getAgent(): AtpAgent {
    const agent = new AtpAgent({ service: this.url })
    agent.configureLabelers([EXAMPLE_LABELER])
    return agent
  }

  getClient(): Client {
    const client = new Client({ service: this.url })
    client.setLabelers([EXAMPLE_LABELER])
    return client
  }

  async close() {
    await this.#stack.disposeAsync()
  }

  async [Symbol.asyncDispose]() {
    await this.close()
  }
}
