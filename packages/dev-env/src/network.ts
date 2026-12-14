import assert from 'node:assert'
import * as uint8arrays from 'uint8arrays'
import { Database as BskyDatabase } from '@atproto/bsky'
import { Database as BsyncDatabase } from '@atproto/bsync'
import { wait } from '@atproto/common-web'
import { Database as OzoneDatabase } from '@atproto/ozone'
import { createServiceJwt } from '@atproto/xrpc-server'
import { TestBsky } from './bsky.js'
import { TestBsync } from './bsync.js'
import { EXAMPLE_LABELER } from './const.js'
import { IntrospectServer } from './introspect.js'
import { TestNetworkNoAppView } from './network-no-appview.js'
import { TestOzone } from './ozone.js'
import { TestPds } from './pds.js'
import { TestPlc } from './plc.js'
import { ReservedPort } from './reserve-port.js'
import { LexiconAuthorityProfile } from './service-profile-lexicon.js'
import { OzoneServiceProfile } from './service-profile-ozone.js'
import { SetupStack, disposableStack } from './setup-stack.js'
import type { TestServerParams } from './types.js'
import { mockNetworkUtilities } from './util.js'

const ADMIN_USERNAME = 'admin'
const ADMIN_PASSWORD = 'admin-pass'

/**
 * The postgres schemas of the services of a network created with this
 * `dbPostgresSchema`.
 */
function serviceSchemas(dbPostgresSchema: string | undefined) {
  return {
    bsync: `bsync_${dbPostgresSchema}`,
    bsky: `appview_${dbPostgresSchema}`,
    ozone: `ozone_${dbPostgresSchema || 'db'}`,
  }
}

export class TestNetwork
  extends TestNetworkNoAppView
  implements AsyncDisposable
{
  constructor(
    public plc: TestPlc,
    public pds: TestPds,
    public bsync: TestBsync,
    public bsky: TestBsky,
    public ozone: TestOzone,
    public introspect?: IntrospectServer,
    disposable?: AsyncDisposable,
  ) {
    super(
      plc,
      pds,
      [],
      undefined,
      disposable ??
        disposableStack((stack) => {
          stack.use(plc)
          stack.use(bsync)
          stack.use(bsky)
          stack.use(pds)
          stack.use(ozone)
          if (introspect) stack.use(introspect)
        }),
    )
  }

  static async create(
    params: Partial<TestServerParams> = {},
  ): Promise<TestNetwork> {
    const redisHost = process.env.REDIS_HOST
    const dbPostgresUrl = params.dbPostgresUrl || process.env.DB_POSTGRES_URL
    assert(dbPostgresUrl, 'Missing postgres url for tests')
    assert(redisHost, 'Missing redis host for tests')
    const dbPostgresSchema =
      params.dbPostgresSchema || process.env.DB_POSTGRES_SCHEMA
    const schemas = serviceSchemas(dbPostgresSchema)

    await using stack = new SetupStack()

    // @NOTE Each service starts once those whose URL it is configured with
    // listen. Ozone and the PDS are configured with each other's URL: ozone
    // takes over a socket held from before either is configured.
    const plc = await TestPlc.create(params.plc ?? {})
    stack.use(plc)

    const ozoneSocket = params.ozone?.port
      ? undefined
      : stack.use(await ReservedPort.create())
    const ozoneUrl = `http://localhost:${ozoneSocket?.port ?? params.ozone?.port}`

    const thirdPartyPds = await TestPds.create({
      didPlcUrl: plc.url,
      ...params.pds,
      inviteRequired: false,
      port: undefined,
    })
    // @NOTE Only needed during setup: closed when create() returns or unwinds
    // (disposing it again through `stack` is a no-op). A SetupStack, so that a
    // failing close() neither masks a setup error nor rejects a finished setup.
    await using setupOnlyStack = stack.use(new SetupStack())
    setupOnlyStack.use(thirdPartyPds)

    // @TODO (?) rework the ServiceProfile to live on a separate PDS instead of
    // requiring to migrate to the main PDS
    const ozoneServiceProfile = await OzoneServiceProfile.create(
      thirdPartyPds,
      ozoneUrl,
    )
    const lexiconAuthorityProfile =
      await LexiconAuthorityProfile.create(thirdPartyPds)

    const bsyncApiKey = 'bsync-api-key'
    const bsync = await TestBsync.create({
      apiKeys: [bsyncApiKey],
      dbUrl: dbPostgresUrl,
      dbSchema: schemas.bsync,
    })
    stack.use(bsync)

    const bsky = await TestBsky.create({
      plcUrl: plc.url,
      bsyncApiKey,
      bsyncUrl: bsync.url,
      rolodexUrl: process.env.BSKY_ROLODEX_URL,
      rolodexIgnoreBadTls: true,
      dbPostgresSchema: schemas.bsky,
      dbPostgresUrl,
      redisHost,
      modServiceDid: ozoneServiceProfile.did,
      labelsFromIssuerDids: [ozoneServiceProfile.did, EXAMPLE_LABELER],
      // Using a static private key results in a static DID, which is useful for e2e tests with the social-app repo.
      privateKey:
        '3f916c70dc69e4c5e83877f013325b11ecac31742e6a42f5c4fb240d0703d9d5=',
      ...params.bsky,
    })
    stack.use(bsky)
    bsync.ctx.dataplaneClients = [bsky.ctx.dataplane]

    const pds = await TestPds.create({
      didPlcUrl: plc.url,
      bskyAppViewUrl: bsky.url,
      bskyAppViewDid: bsky.ctx.cfg.serverDid,
      modServiceUrl: ozoneUrl,
      modServiceDid: ozoneServiceProfile.did,
      lexiconDidAuthority: lexiconAuthorityProfile.did,
      ...params.pds,
    })
    stack.use(pds)

    // mock before any events start flowing from pds so that we don't miss e.g. any handle resolutions.
    mockNetworkUtilities(pds, bsky)
    bsky.subscribeRepos(`ws://localhost:${pds.port}`)

    const ozone = await TestOzone.create({
      socket: ozoneSocket,
      plcUrl: plc.url,
      signingKey: ozoneServiceProfile.key,
      serverDid: ozoneServiceProfile.did,
      dbPostgresSchema: schemas.ozone,
      dbPostgresUrl,
      appviewUrl: bsky.url,
      appviewDid: bsky.ctx.cfg.serverDid,
      appviewPushEvents: true,
      pdsUrl: pds.url,
      pdsDid: pds.ctx.cfg.service.did,
      verifierDid: ozoneServiceProfile.did,
      verifierUrl: pds.url,
      verifierPassword: 'temp',
      ...params.ozone,
    })
    stack.use(ozone)

    await ozoneServiceProfile.migrateTo(pds)
    await ozoneServiceProfile.createRecords()

    await lexiconAuthorityProfile.migrateTo(pds)
    await lexiconAuthorityProfile.createRecords()

    await ozone.addAdminDid(ozoneServiceProfile.did)
    await ozone.createPolicies()

    await thirdPartyPds.processAll()
    await pds.processAll()
    await ozone.processAll()
    await bsky.sub.processAll()
    await bsky.bsyncSub.processAll(await bsync.getStreamHeads())

    // Weird but if we do this before pds.processAll() somehow appview loses this user and tests in different parts fail because appview doesn't return this user in various contexts anymore
    const ozoneVerifierPassword =
      await ozoneServiceProfile.createAppPasswordForVerification()
    if (ozone.daemon.ctx.cfg.verifier) {
      ozone.daemon.ctx.cfg.verifier.password = ozoneVerifierPassword
    }

    let introspect: IntrospectServer | undefined = undefined
    if (params.introspect?.port) {
      const introspectServer = await IntrospectServer.start(
        params.introspect.port,
        plc,
        pds,
        bsync,
        bsky,
        ozone,
      )
      stack.use(introspectServer)
      introspect = introspectServer
    }

    return new TestNetwork(
      plc,
      pds,
      bsync,
      bsky,
      ozone,
      introspect,
      stack.move(),
    )
  }

  /**
   * Migrates the postgres schemas that {@link TestNetwork.create} uses with
   * these params, so that a network created on that database, or on a copy of
   * it (`CREATE DATABASE … TEMPLATE`), has no migration left to run.
   */
  static async migrate(
    params: Pick<TestServerParams, 'dbPostgresUrl' | 'dbPostgresSchema'>,
  ): Promise<void> {
    const url = params.dbPostgresUrl
    const schemas = serviceSchemas(params.dbPostgresSchema)
    await using stack = new AsyncDisposableStack()
    const dbs = [
      new BsyncDatabase({ url, schema: schemas.bsync }),
      new BskyDatabase({ url, schema: schemas.bsky }),
      new OzoneDatabase({ url, schema: schemas.ozone }),
    ]
    for (const db of dbs) stack.defer(() => db.close())
    // @NOTE One at a time: kysely's migration lock is database-wide.
    for (const db of dbs) await db.migrateToLatestOrThrow()
  }

  async processFullSubscription(timeout = 5000) {
    const sub = this.bsky.sub
    // If the subscription is not running, there is no point in
    // waiting for it to process events
    if (!sub.running) return
    const start = Date.now()
    const lastSeq = await this.pds.ctx.sequencer.curr()
    if (!lastSeq) return
    while (Date.now() - start < timeout) {
      await sub.processAll()
      const runnerCursor = await sub.getCursor()
      // if subscription claims to be done, ensure we are at the most recent cursor from PDS, else wait to process again
      // (the subscription may claim to be finished before the PDS has even emitted it's event)
      if (runnerCursor && runnerCursor >= lastSeq) {
        return
      }
      await wait(5)
    }
    throw new Error(`Sequence was not processed within ${timeout}ms`)
  }

  async processAll(timeout?: number) {
    await this.pds.processAll()
    await this.ozone.processAll()
    await this.bsky.sub.processAll()
    await this.bsky.bsyncSub.processAll(
      await this.bsync.getStreamHeads(),
      timeout,
    )
    await this.processFullSubscription(timeout)
  }

  async serviceHeaders(did: string, lxm: string, aud?: string) {
    const keypair = await this.pds.ctx.actorStore.keypair(did)
    const jwt = await createServiceJwt({
      iss: did,
      aud: aud ?? this.bsky.ctx.cfg.serverDid,
      lxm,
      keypair,
    })
    return { authorization: `Bearer ${jwt}` }
  }

  async adminHeaders({
    username = ADMIN_USERNAME,
    password = ADMIN_PASSWORD,
  }: {
    username?: string
    password?: string
  }) {
    return {
      authorization:
        'Basic ' +
        uint8arrays.toString(
          uint8arrays.fromString(`${username}:${password}`, 'utf8'),
          'base64pad',
        ),
    }
  }

  async close() {
    try {
      await this.processAll()
    } finally {
      await super.close()
    }
  }

  async [Symbol.asyncDispose]() {
    await this.close()
  }
}
