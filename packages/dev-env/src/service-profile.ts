import assert from 'node:assert'
import * as plc from '@did-plc/lib'
import type { AtpAgent } from '@atproto/api'
import { type Keypair, Secp256k1Keypair } from '@atproto/crypto'
import type { DidString } from '@atproto/lex-schema'
import { createServiceJwt } from '@atproto/xrpc-server'
import type { TestPds } from './pds.js'

export type ServiceUserDetails = {
  email: string
  handle: string
  password: string
}

type PlcServices = plc.UnsignedOperation['services']
type PlcVerificationMethods = plc.UnsignedOperation['verificationMethods']

export type ServiceIdentityOptions = {
  services?: PlcServices
  verificationMethods?: PlcVerificationMethods
}

/**
 * The account of a service, whose DID exists on the PLC before any PDS hosts
 * it, so that services can be configured with the DID before they start.
 */
export class ServiceProfile {
  /** Rotation and signing key of the DID until a PDS hosts its account */
  readonly #didKey: Keypair
  readonly #plcUrl: string
  #agent?: AtpAgent

  protected constructor(
    readonly did: DidString,
    didKey: Keypair,
    plcUrl: string,
    protected readonly userDetails: ServiceUserDetails,
  ) {
    this.#didKey = didKey
    this.#plcUrl = plcUrl
  }

  protected static async createDid(
    plcUrl: string,
    handle: string,
    options: ServiceIdentityOptions = {},
  ): Promise<{ did: DidString; didKey: Keypair }> {
    const didKey = await Secp256k1Keypair.create()
    const op = await plc.signOperation(
      {
        type: 'plc_operation',
        rotationKeys: [didKey.did()],
        verificationMethods: {
          ...options.verificationMethods,
          atproto: didKey.did(),
        },
        alsoKnownAs: [`at://${handle}`],
        services: { ...options.services },
        prev: null,
      },
      didKey,
    )
    const did = (await plc.didForCreateOp(op)) as DidString
    await new plc.Client(plcUrl).sendOperation(did, op)
    return { did, didKey }
  }

  /** @note authenticated as the service once its account was created */
  protected get agent(): AtpAgent {
    assert(this.#agent, 'No account yet: call createAccount()')
    return this.#agent
  }

  /**
   * Creates the account of the DID on `pds`, then points the DID to it, which
   * hands the DID's rotation and signing over to the PDS.
   */
  async createAccount(pds: TestPds): Promise<void> {
    const agent = pds.getAgent()

    const serviceAuth = await createServiceJwt({
      iss: this.did,
      aud: pds.ctx.cfg.service.did,
      lxm: 'com.atproto.server.createAccount',
      keypair: this.#didKey,
    })

    const inviteCode = pds.ctx.cfg.invites.required
      ? await agent.com.atproto.server
          .createInviteCode(
            { useCount: 1 },
            {
              encoding: 'application/json',
              headers: pds.adminAuthHeaders(),
            },
          )
          .then((res) => res.data.code)
      : undefined

    // @NOTE Created deactivated, as the DID does not name this PDS yet
    await agent.createAccount(
      { ...this.userDetails, inviteCode, did: this.did },
      {
        encoding: 'application/json',
        headers: { authorization: `Bearer ${serviceAuth}` },
      },
    )

    const { data: credentials } =
      await agent.com.atproto.identity.getRecommendedDidCredentials()

    const plcClient = new plc.Client(this.#plcUrl)
    const lastOp = await plcClient.getLastOp(this.did)
    assert(lastOp.type !== 'plc_tombstone', `${this.did} is tombstoned`)
    const operation = await plc.createUpdateOp(
      lastOp,
      this.#didKey,
      (data) => ({
        ...data,
        rotationKeys: credentials.rotationKeys ?? data.rotationKeys,
        alsoKnownAs: credentials.alsoKnownAs ?? data.alsoKnownAs,
        verificationMethods: {
          ...data.verificationMethods,
          ...(credentials.verificationMethods as PlcVerificationMethods),
        },
        services: {
          ...data.services,
          ...(credentials.services as PlcServices),
        },
      }),
    )

    // @NOTE Through the PDS, which sequences the identity change
    await agent.com.atproto.identity.submitPlcOperation({ operation })
    await agent.com.atproto.server.activateAccount()

    this.#agent = agent
  }
}
