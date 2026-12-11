import assert from 'node:assert'
import * as plc from '@did-plc/lib'
import * as ui8 from 'uint8arrays'
import { AtpAgent } from '@atproto/api'
import { type Keypair, Secp256k1Keypair } from '@atproto/crypto'
import { Client } from '@atproto/lex-client'
import type { DidString } from '@atproto/lex-schema'
import * as ozone from '@atproto/ozone'
import { createServiceJwt } from '@atproto/xrpc-server'
import { ADMIN_PASSWORD, EXAMPLE_LABELER } from './const.js'
import { ModeratorClient } from './moderator-client.js'
import { ReservedPort } from './reserve-port.js'
import { SetupStack, disposableStack } from './setup-stack.js'
import type { DidAndKey, OzoneConfig } from './types.js'
import { createDidAndKey } from './util.js'

export class TestOzone implements AsyncDisposable {
  readonly #disposable: AsyncDisposable

  constructor(
    public url: string,
    public port: number,
    public server: ozone.OzoneService,
    public daemon: ozone.OzoneDaemon,
    public adminAccnt: DidAndKey,
    public moderatorAccnt: DidAndKey,
    public triageAccnt: DidAndKey,
    disposable?: AsyncDisposable,
  ) {
    this.#disposable =
      disposable ??
      disposableStack((stack) => {
        stack.defer(() => daemon.destroy())
        stack.defer(() => server.destroy())
      })
  }

  static async create({
    socket: givenSocket,
    ...config
  }: OzoneConfig): Promise<TestOzone> {
    await using stack = new SetupStack()

    // @NOTE The config names ozone's own URL: unless a port is given, it takes
    // over a socket listening from before it is configured. (Given both,
    // start() checks that the socket listens on that port.)
    const socket =
      givenSocket ?? (config.port ? undefined : await ReservedPort.create())
    if (socket) stack.use(socket)
    const port = config.port || socket?.port
    assert(port, 'Expected a port or a socket')
    const url = `http://localhost:${port}`

    const serviceKeypair =
      config.signingKey ?? (await Secp256k1Keypair.create({ exportable: true }))
    const signingKeyHex = ui8.toString(await serviceKeypair.export(), 'hex')
    let serverDid = config.serverDid
    if (!serverDid) {
      serverDid = await createOzoneDid(config.plcUrl, serviceKeypair)
    }

    const admin = await createDidAndKey({
      plcUrl: config.plcUrl,
      handle: 'admin.ozone',
      pds: 'https://pds.invalid',
    })

    const moderator = await createDidAndKey({
      plcUrl: config.plcUrl,
      handle: 'moderator.ozone',
      pds: 'https://pds.invalid',
    })

    const triage = await createDidAndKey({
      plcUrl: config.plcUrl,
      handle: 'triage.ozone',
      pds: 'https://pds.invalid',
    })

    const env: ozone.OzoneEnvironment = {
      devMode: true,
      version: '0.0.0',
      didPlcUrl: config.plcUrl,
      publicUrl: url,
      serverDid,
      signingKeyHex,
      ...config,
      port,
      adminPassword: ADMIN_PASSWORD,
      adminDids: [...(config.adminDids ?? []), admin.did],
      moderatorDids: [
        ...(config.moderatorDids ?? []),
        config.appviewDid,
        moderator.did,
      ],
      triageDids: [...(config.triageDids ?? []), triage.did],
    }

    // Separate migration db in case migration changes some connection state that we need in the tests, e.g. "alter database ... set ..."
    {
      // @NOTE closed when this block exits, whether migrating succeeded or not
      await using migrationStack = new SetupStack()
      const migrationDb = new ozone.Database({
        schema: config.dbPostgresSchema,
        url: config.dbPostgresUrl,
      })
      migrationStack.use(migrationDb)
      if (config.migration) {
        await migrationDb.migrateToOrThrow(config.migration)
      } else {
        await migrationDb.migrateToLatestOrThrow()
      }
    }

    const cfg = ozone.envToCfg(env)
    const secrets = ozone.envToSecrets(env)

    // @NOTE Created (not started) before the server, so that disposal, most
    // recent first, destroys the server before the daemon.
    const daemon = await ozone.OzoneDaemon.create(cfg, secrets)
    stack.defer(() => daemon.destroy())

    // api server
    const server = await ozone.OzoneService.create(cfg, secrets, {
      imgInvalidator: config.imgInvalidator,
      videoInvalidator: config.videoInvalidator,
    })
    stack.defer(() => server.destroy())
    await server.start({ socket: socket?.server })

    await daemon.start()
    // don't do event reversal in dev-env
    await daemon.ctx.eventReverser.destroy()

    return new TestOzone(
      url,
      port,
      server,
      daemon,
      admin,
      moderator,
      triage,
      stack.move(),
    )
  }

  get ctx(): ozone.AppContext {
    return this.server.ctx
  }

  /** @deprecated use {@link getClient} instead */
  getAgent(): AtpAgent {
    const agent = new AtpAgent({ service: this.url })
    agent.configureLabelers([EXAMPLE_LABELER])
    return agent
  }

  getClient(): Client {
    return new Client(this.url, {
      labelers: [EXAMPLE_LABELER],
    })
  }

  getModClient() {
    return new ModeratorClient(this)
  }

  async addAdminDid(did: DidString) {
    await this.ctx.teamService(this.ctx.db).create({
      did,
      disabled: false,
      handle: null,
      displayName: null,
      lastUpdatedBy: this.ctx.cfg.service.did,
      role: 'tools.ozone.team.defs#roleAdmin',
    })
    this.ctx.cfg.access.admins.push(did)
  }

  async addModeratorDid(did: DidString) {
    await this.ctx.teamService(this.ctx.db).create({
      did,
      disabled: false,
      handle: null,
      displayName: null,
      lastUpdatedBy: this.ctx.cfg.service.did,
      role: 'tools.ozone.team.defs#roleModerator',
    })
    this.ctx.cfg.access.moderators.push(did)
  }

  async addTriageDid(did: DidString) {
    await this.ctx.teamService(this.ctx.db).create({
      did,
      disabled: false,
      handle: null,
      displayName: null,
      lastUpdatedBy: this.ctx.cfg.service.did,
      role: 'tools.ozone.team.defs#roleTriage',
    })
    this.ctx.cfg.access.triage.push(did)
  }

  async createPolicies() {
    const now = new Date()
    const defaultOptions = {
      managerRole: 'tools.ozone.team.defs#roleAdmin' as const,
      scope: 'instance' as const,
      did: this.ctx.cfg.service.did,
      lastUpdatedBy: this.ctx.cfg.service.did,
      createdBy: this.ctx.cfg.service.did,
      createdAt: now,
      updatedAt: now,
    }
    await this.ctx.settingService(this.ctx.db).upsert({
      ...defaultOptions,
      key: 'tools.ozone.setting.severityLevels',
      value: {
        'sev-2': {
          strikeCount: 2,
          expiryInDays: 90,
        },
        'sev-4': {
          strikeCount: 4,
          expiryInDays: 365,
        },
        'sev-7': {
          needsTakedown: true,
          description: 'Sever violation, immedate account takedown',
        },
        'custom-sev': {
          strikeCount: 4,
          firstOccurrenceStrikeCount: 8,
          description: 'First offense harsher penalty, on subsequent less',
        },
      },
      description: 'Severity levels and strike count mapping for policies',
    })
    await this.ctx.settingService(this.ctx.db).upsert({
      ...defaultOptions,
      key: 'tools.ozone.setting.policyList',
      value: {
        'policy-one': {
          name: 'Policy One',
          description: 'Policy for handling user behavior',
          severityLevels: {
            'sev-1': {
              description: 'Minor infraction',
              isDefault: true,
            },
            'sev-2': {
              description: 'Moderate infraction',
              isDefault: false,
            },
          },
        },
        'policy-two': {
          name: 'Policy Two',
          description: 'Policy for handling user action',
          severityLevels: {
            'sev-4': {
              description: 'Moderate infraction',
              isDefault: false,
            },
            'sev-5': {
              description: 'Severe infraction',
              isDefault: false,
            },
          },
        },
      },
      description: 'Moderation policies to be associated with actions',
    })
  }

  async modHeaders(
    lxm: string,
    role: 'admin' | 'moderator' | 'triage' = 'moderator',
  ) {
    const account =
      role === 'admin'
        ? this.adminAccnt
        : role === 'moderator'
          ? this.moderatorAccnt
          : this.triageAccnt
    const jwt = await createServiceJwt({
      iss: account.did,
      aud: this.ctx.cfg.service.did,
      lxm,
      keypair: account.key,
    })
    return { authorization: `Bearer ${jwt}` }
  }

  async processAll() {
    await this.ctx.backgroundQueue.processAll()
    await this.daemon.processAll()
  }

  async close() {
    await this.#disposable[Symbol.asyncDispose]()
  }

  async [Symbol.asyncDispose]() {
    await this.close()
  }
}

export const createOzoneDid = async (
  plcUrl: string,
  keypair: Keypair,
): Promise<DidString> => {
  const plcClient = new plc.Client(plcUrl)
  const plcOp = await plc.signOperation(
    {
      type: 'plc_operation',
      alsoKnownAs: [],
      rotationKeys: [keypair.did()],
      verificationMethods: {
        atproto_label: keypair.did(),
      },
      services: {
        atproto_labeler: {
          type: 'AtprotoLabeler',
          endpoint: 'https://ozone.public.url',
        },
      },
      prev: null,
    },
    keypair,
  )
  const did = await plc.didForCreateOp(plcOp)
  await plcClient.sendOperation(did, plcOp)
  return did as DidString
}
