import { createPrivateKey } from 'node:crypto'
import { once } from 'node:events'
import type * as http from 'node:http'
import * as plcLib from '@did-plc/lib'
import { secp256k1 } from '@noble/curves/secp256k1'
import { type HttpTerminator, createHttpTerminator } from 'http-terminator'
import * as jose from 'jose'
import * as ui8 from 'uint8arrays'
import { AtpAgent } from '@atproto/api'
import { getVerificationMaterial } from '@atproto/common'
import { type Secp256k1Keypair, randomStr } from '@atproto/crypto'
import type { ReservedPort } from '@atproto/dev-env'
import { IdResolver, getDidKeyFromMultibase } from '@atproto/identity'
import { Client } from '@atproto/lex'
import type { DidString, HandleString } from '@atproto/syntax'
import {
  AuthRequiredError,
  createServer,
  createServiceJwt,
  parseReqNsid,
  verifyJwt as verifyServiceJwt,
} from '@atproto/xrpc-server'
import {
  bearerTokenFromReq,
  createPublicKeyObject,
} from '../src/auth-verifier.js'
import { com, internal } from '../src/lexicons/index.js'

interface Account {
  did: DidString
  handle: HandleString
  email?: string
}

interface MockEntrywayOpts {
  /** Held from before the PDS, which names the entryway's URL, is configured */
  socket: ReservedPort
  serviceDid: string
  plcUrl: string
  pdsUrl: string
  pdsDid: string
  adminPassword: string
  jwtSigningKey: Secp256k1Keypair
  plcRotationKey: Secp256k1Keypair
}

type AccessAuthResult = { credentials: { did: string; type: 'access' } }
type ServiceAuthResult = { credentials: { did: string; type: 'service' } }

export class MockEntryway {
  public url: string
  public serviceDid: string
  public plcRotationKey: Secp256k1Keypair
  public idResolver: IdResolver
  /** Whether new accounts' genesis ops name a KEM key reserved on the PDS. */

  get includeKemKey(): boolean {
    return this.settings.includeKemKey
  }
  set includeKemKey(include: boolean) {
    this.settings.includeKemKey = include
  }

  protected server: http.Server
  protected terminator: HttpTerminator
  protected accounts = new Map<string, Account>()
  protected plcClient: plcLib.Client
  protected pdsClient: Client
  protected adminPassword: string

  private constructor(
    server: http.Server,
    terminator: HttpTerminator,
    idResolver: IdResolver,
    opts: MockEntrywayOpts,
    protected settings: { includeKemKey: boolean },
  ) {
    this.server = server
    this.terminator = terminator
    this.url = opts.socket.url
    this.serviceDid = opts.serviceDid
    this.plcRotationKey = opts.plcRotationKey
    this.idResolver = idResolver
    this.plcClient = new plcLib.Client(opts.plcUrl)
    this.pdsClient = new Client({ service: opts.pdsUrl })
    this.adminPassword = opts.adminPassword
  }

  static async create(opts: MockEntrywayOpts): Promise<MockEntryway> {
    const privateKeyRaw = await opts.jwtSigningKey.export()
    const publicKeyRaw = secp256k1.getPublicKey(privateKeyRaw, false)
    const jwtPrivateKey = createPrivateKey({
      format: 'jwk',
      key: {
        kty: 'EC',
        crv: 'secp256k1',
        d: ui8.toString(privateKeyRaw, 'base64url'),
        x: ui8.toString(publicKeyRaw.subarray(1, 33), 'base64url'),
        y: ui8.toString(publicKeyRaw.subarray(33, 65), 'base64url'),
      },
    })
    const jwtPublicKey = createPublicKeyObject(
      opts.jwtSigningKey.publicKeyStr('hex'),
    )

    const plcClient = new plcLib.Client(opts.plcUrl)
    const pdsAgent = new AtpAgent({ service: opts.pdsUrl })
    const pdsClient = new Client({ service: opts.pdsUrl })
    const idResolver = new IdResolver({
      plcUrl: opts.plcUrl,
      safeFetch: globalThis.fetch,
    })

    const accounts = new Map<string, Account>()

    const getSigningKey = async (
      iss: string,
      forceRefresh: boolean,
    ): Promise<string> => {
      const [did, serviceId] = iss.split('#')
      if (serviceId) {
        throw new AuthRequiredError('no service id expected in iss claim')
      }
      const didDoc = await idResolver.did.resolve(did, forceRefresh)
      if (!didDoc) {
        throw new AuthRequiredError(`could not resolve did: ${did}`)
      }
      const parsedKey = getVerificationMaterial(didDoc, 'atproto')
      if (!parsedKey) {
        throw new AuthRequiredError('missing or bad key in did doc')
      }
      const didKey = getDidKeyFromMultibase(parsedKey)
      if (!didKey) {
        throw new AuthRequiredError('missing or bad key in did doc')
      }
      return didKey
    }

    const bearerToken = (req: http.IncomingMessage): string => {
      const token = bearerTokenFromReq(req)
      if (!token) {
        throw new AuthRequiredError('missing bearer token')
      }
      return token
    }

    // Auth: verify user access token (typ: 'at+jwt') signed by entryway
    const accessAuth = async ({
      req,
    }: {
      req: http.IncomingMessage
    }): Promise<AccessAuthResult> => {
      try {
        const token = bearerToken(req)
        const { protectedHeader, payload } = await jose.jwtVerify(
          token,
          jwtPublicKey,
        )
        if (protectedHeader.typ !== 'at+jwt') {
          throw new AuthRequiredError('expected typ: at+jwt')
        }
        if (!payload.sub) {
          throw new AuthRequiredError('missing sub in token')
        }
        return { credentials: { did: payload.sub, type: 'access' } }
      } catch (err) {
        console.log(err)
        throw err
      }
    }

    // Auth: verify service auth token from PDS (no typ / typ !== 'at+jwt')
    const serviceAuth = async ({
      req,
    }: {
      req: http.IncomingMessage
    }): Promise<ServiceAuthResult> => {
      try {
        const token = bearerToken(req)
        const { typ } = jose.decodeProtectedHeader(token)
        if (typ === 'at+jwt') {
          throw new AuthRequiredError(
            'expected service auth: typ must not be at+jwt',
          )
        }
        const nsid = parseReqNsid(req)
        const payload = await verifyServiceJwt(
          token,
          opts.serviceDid,
          nsid,
          getSigningKey,
        )
        return { credentials: { did: payload.iss, type: 'service' } }
      } catch (err) {
        console.log(err)
        throw err
      }
    }

    // Auth: service auth when a bearer token is present, unauthenticated otherwise
    const serviceAuthOptional = async ({
      req,
    }: {
      req: http.IncomingMessage
    }): Promise<ServiceAuthResult | { credentials: null }> => {
      if (!bearerTokenFromReq(req)) {
        return { credentials: null }
      }
      return serviceAuth({ req })
    }

    // Auth: accept either access token or service auth
    const accessOrServiceAuth = async ({
      req,
    }: {
      req: http.IncomingMessage
    }): Promise<AccessAuthResult | ServiceAuthResult> => {
      const token = bearerToken(req)
      const { typ } = jose.decodeProtectedHeader(token)
      if (typ === 'at+jwt') {
        return accessAuth({ req })
      }
      return serviceAuth({ req })
    }

    const settings = { includeKemKey: true }
    const server = createServer()

    server.add(com.atproto.server.createAccount, {
      auth: serviceAuthOptional,
      handler: async ({ input, auth }) => {
        const { email, handle } = input.body

        let did: DidString
        if (input.body.did) {
          // Migrating an existing account in: the user proves control of the
          // DID with a service auth token minted by their current PDS. The
          // entryway then asks the PDS to create the (deactivated) account,
          // authenticating with its own service JWT.
          //
          // -> entryway(server.createAccount) [verify user service auth]
          // -> pds(server.createAccount)      [entryway service auth, create deactivated]
          if (
            auth.credentials?.type !== 'service' ||
            auth.credentials.did !== input.body.did
          ) {
            throw new AuthRequiredError(
              `Missing auth to create account with did: ${input.body.did}`,
            )
          }
          did = input.body.did
          const serviceJwt = await createServiceJwt({
            iss: opts.serviceDid,
            aud: opts.pdsDid,
            lxm: com.atproto.server.createAccount.$lxm,
            keypair: opts.jwtSigningKey,
          })
          await pdsAgent.com.atproto.server.createAccount(
            { did, handle },
            {
              encoding: 'application/json',
              headers: { authorization: `Bearer ${serviceJwt}` },
            },
          )
        } else {
          // Reserve a signing key on the PDS
          const {
            data: { signingKey },
          } = await pdsAgent.com.atproto.server.reserveSigningKey({})

          // Create PLC operation, publishing a KEM key reserved on the PDS
          const plcCreate = settings.includeKemKey
            ? await plcLib.createOp({
                signingKey,
                kemKey: (
                  await pdsClient.call(com.atproto.server.reserveKemKey, {})
                ).kemKey,
                rotationKeys: [opts.plcRotationKey.did()],
                handle,
                pds: opts.pdsUrl,
                signer: opts.plcRotationKey,
              })
            : await plcLib.createOp({
                signingKey,
                rotationKeys: [opts.plcRotationKey.did()],
                handle,
                pds: opts.pdsUrl,
                signer: opts.plcRotationKey,
              })

          // Create account on PDS. No auth needed: the PDS checks that the
          // genesis op is signed by the entryway's rotation key.
          await pdsAgent.com.atproto.server.createAccount({
            did: plcCreate.did,
            handle,
            plcOp: plcCreate.op,
          })
          did = plcCreate.did as DidString
        }

        // Store account in memory
        accounts.set(did, { did, handle, email })

        // Sign access + refresh JWTs
        const now = Math.floor(Date.now() / 1000)
        const accessJwt = await new jose.SignJWT({
          scope: 'com.atproto.access',
        })
          .setProtectedHeader({ alg: 'ES256K', typ: 'at+jwt' })
          .setSubject(did)
          .setAudience(opts.pdsDid)
          .setIssuedAt(now)
          .setExpirationTime(now + 60 * 60)
          .setJti(randomStr(16, 'base32'))
          .sign(jwtPrivateKey)

        const refreshJwt = await new jose.SignJWT({
          scope: 'com.atproto.refresh',
        })
          .setProtectedHeader({ alg: 'ES256K', typ: 'at+jwt' })
          .setSubject(did)
          .setAudience(opts.pdsDid)
          .setIssuedAt(now)
          .setExpirationTime(now + 90 * 24 * 60 * 60)
          .setJti(randomStr(16, 'base32'))
          .sign(jwtPrivateKey)

        return {
          encoding: 'application/json' as const,
          body: {
            did,
            handle,
            accessJwt,
            refreshJwt,
          },
        }
      },
    })

    server.add(com.atproto.server.activateAccount, {
      auth: accessAuth,
      handler: async ({ auth }) => {
        // -> pds(server.activateAccount)      [proxied here]
        // -> entryway(server.activateAccount)
        // -> pds(admin.updateSubjectStatus)   [validate did doc, activate]
        await pdsAgent.com.atproto.admin.updateSubjectStatus(
          {
            subject: com.atproto.admin.defs.repoRef.$build({
              did: auth.credentials.did as DidString,
            }),
            deactivated: { applied: false },
          },
          {
            encoding: 'application/json',
            headers: adminHeaders(opts.adminPassword),
          },
        )
      },
    })

    server.add(com.atproto.server.getSession, {
      auth: accessOrServiceAuth,
      handler: async ({ auth }) => {
        const account = accounts.get(auth.credentials.did)
        if (!account) {
          throw new Error(
            `Could not find account for DID: ${auth.credentials.did}`,
          )
        }
        return {
          encoding: 'application/json' as const,
          body: {
            did: account.did,
            handle: account.handle,
            email: account.email,
            emailConfirmed: false,
          },
        }
      },
    })

    server.add(com.atproto.identity.updateHandle, {
      auth: serviceAuth,
      handler: async ({ auth, input }) => {
        // The PDS sends { did, handle } where did is the target user
        const body = input.body as typeof input.body & { did?: string }
        const targetDid = body.did || auth.credentials.did
        const newHandle = body.handle

        // Update handle in PLC
        await plcClient.updateHandle(targetDid, opts.plcRotationKey, newHandle)

        // Update in-memory account
        const account = accounts.get(targetDid)
        if (account) {
          account.handle = newHandle
        }

        // Notify PDS via admin endpoint
        await pdsAgent.com.atproto.admin.updateAccountHandle(
          { did: targetDid, handle: newHandle },
          {
            headers: adminHeaders(opts.adminPassword),
            encoding: 'application/json',
          },
        )
      },
    })

    // @ts-expect-error protected
    const { routes } = server
    routes.get('/.well-known/atproto-did', (req, res) => {
      const handle = req.hostname
      const account = [...accounts.values()].find(
        (acc) => acc.handle === handle,
      )
      if (!account) {
        res.status(404).send('User not found')
        return
      }
      res.type('text/plain').send(account.did)
    })

    const httpServer = server.router.listen(opts.socket.server)
    await once(httpServer, 'listening')
    const terminator = createHttpTerminator({ server: httpServer })

    const instance = new MockEntryway(
      httpServer,
      terminator,
      idResolver,
      opts,
      settings,
    )
    instance.accounts = accounts

    return instance
  }

  adminHeaders() {
    return adminHeaders(this.adminPassword)
  }

  async prepareSpacesMigration(did: DidString) {
    return this.pdsClient.call(
      internal.pds.prepareSpacesMigration,
      { did },
      { headers: this.adminHeaders() },
    )
  }

  async completeSpacesMigration(did: DidString): Promise<void> {
    await this.pdsClient.call(
      internal.pds.completeSpacesMigration,
      { did },
      { headers: this.adminHeaders() },
    )
  }

  /** Publishes the account's KEM key in PLC, as the entryway does. */
  async publishKemKey(did: DidString): Promise<string> {
    const { kemKey } = await this.prepareSpacesMigration(did)
    await this.plcClient.updateData(did, this.plcRotationKey, (op) => ({
      ...op,
      verificationMethods: { ...op.verificationMethods, atproto_kem: kemKey },
    }))
    await this.completeSpacesMigration(did)
    return kemKey
  }

  getAccount(did: string): Account | undefined {
    return this.accounts.get(did)
  }

  // e.g. for representing accounts on other pdses behind the entryway
  addAccount(account: Account): void {
    this.accounts.set(account.did, account)
  }

  async destroy(): Promise<void> {
    await this.terminator.terminate()
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.destroy()
  }
}

const adminHeaders = (adminPassword: string) => {
  const adminAuth = Buffer.from(`admin:${adminPassword}`).toString('base64')
  return { authorization: `Basic ${adminAuth}` }
}
