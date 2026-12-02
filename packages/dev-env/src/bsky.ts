import { Client as PlcClient } from '@did-plc/lib'
import * as ui8 from 'uint8arrays'
import { AtpAgent } from '@atproto/api'
import * as bsky from '@atproto/bsky'
import { SECOND } from '@atproto/common-web'
import { Secp256k1Keypair } from '@atproto/crypto'
import { Client } from '@atproto/lex-client'
import type { UriString } from '@atproto/lex-schema'
import type { DidString } from '@atproto/syntax'
import { ADMIN_PASSWORD, EXAMPLE_LABELER } from './const.js'
import getPort from './get-port.js'
import { SetupStack, disposableStack } from './setup-stack.js'
import type { BskyConfig } from './types.js'
export * from '@atproto/bsky'

export class TestBsky implements AsyncDisposable {
  readonly #disposable: AsyncDisposable

  constructor(
    public url: UriString,
    public port: number,
    public db: bsky.Database,
    public server: bsky.BskyAppView,
    public dataplane: bsky.DataPlaneServer,
    public bsyncSub: bsky.BsyncSubscription,
    public sub: bsky.RepoSubscription,
    public serverDid: DidString,
    disposable?: AsyncDisposable,
  ) {
    this.#disposable =
      disposable ??
      disposableStack((stack) => {
        stack.defer(() => db.close())
        stack.use(sub)
        stack.use(dataplane)
        stack.defer(() => bsyncSub.destroy())
        stack.use(server)
      })
  }

  static async create(cfg: BskyConfig): Promise<TestBsky> {
    const serviceKeypair = cfg.privateKey
      ? await Secp256k1Keypair.import(cfg.privateKey)
      : await Secp256k1Keypair.create()
    const plcClient = new PlcClient(cfg.plcUrl)

    const port = cfg.port || (await getPort())
    const url: UriString = `http://localhost:${port}`
    const serverDid = (await plcClient.createDid({
      signingKey: serviceKeypair.did(),
      rotationKeys: [serviceKeypair.did()],
      handle: 'bsky.test',
      pds: `http://localhost:${port}`,
      signer: serviceKeypair,
    })) as DidString

    const endpoint = `http://localhost:${port}`

    await plcClient.updateData(serverDid, serviceKeypair, (x) => {
      x.services['bsky_notif'] = {
        type: 'BskyNotificationService',
        endpoint,
      }
      x.services['bsky_appview'] = {
        type: 'BskyAppView',
        endpoint,
      }
      return x
    })

    await using stack = new SetupStack()

    // shared across server, ingester, and indexer in order to share pool, avoid too many pg connections.
    const db = new bsky.Database({
      url: cfg.dbPostgresUrl,
      schema: cfg.dbPostgresSchema,
      poolSize: 10,
    })
    stack.defer(() => db.close())

    const dataplanePort = await getPort()
    const dataplane = await bsky.DataPlaneServer.create(
      db,
      dataplanePort,
      cfg.plcUrl,
      // Resolves against an in-process PLC on localhost.
      globalThis.fetch,
    )
    // @NOTE Registered before the dataplane (disposal runs most recent first),
    // so that the dataplane is destroyed before the subscription.
    const sub = new bsky.RepoSubscription({
      service: cfg.repoProvider,
      db,
      idResolver: dataplane.idResolver,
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
    stack.use(sub)
    stack.use(dataplane)

    const config = new bsky.ServerConfig({
      version: 'unknown',
      port,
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
      adminPasswords: [ADMIN_PASSWORD],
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

    await server.start()

    bsyncSub.start()
    void sub.start()

    return new TestBsky(
      url,
      port,
      db,
      server,
      dataplane,
      bsyncSub,
      sub,
      serverDid,
      stack.move(),
    )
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

  adminAuth(): string {
    const [password] = this.ctx.cfg.adminPasswords
    return (
      'Basic ' +
      ui8.toString(ui8.fromString(`admin:${password}`, 'utf8'), 'base64pad')
    )
  }

  adminAuthHeaders() {
    return {
      authorization: this.adminAuth(),
    }
  }

  async close() {
    await this.#disposable[Symbol.asyncDispose]()
  }

  async [Symbol.asyncDispose]() {
    await this.close()
  }
}
