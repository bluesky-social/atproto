import { assert, describe, expect, test, vi } from 'vitest'
import { AtpAgent } from '@atproto/api'
import { Secp256k1Keypair } from '@atproto/crypto'
import {
  ReservedPort,
  SeedClient,
  TestPds,
  TestPlc,
  mockNetworkUtilities,
  mockResolvers,
} from '@atproto/dev-env'
import type { DidDocument } from '@atproto/identity'
import type { DidString } from '@atproto/syntax'
import {
  createServiceAuthHeaders,
  createServiceJwt,
} from '@atproto/xrpc-server'
import { com } from '../src/lexicons/index.js'
import { MockEntryway } from './entryway-mock.js'

const ENTRYWAY_DID = 'did:web:entryway.test'
const PDS_DID = 'did:example:pds'

const it = test
  // What the PDS knows the entryway by.
  .extend('entrywayKeys', { scope: 'file' }, async () => ({
    jwtSigningKey: await Secp256k1Keypair.create({ exportable: true }),
    plcRotationKey: await Secp256k1Keypair.create({ exportable: true }),
  }))
  // The PDS is configured with the entryway's URL, and the entryway with the
  // PDS's: the entryway takes over this socket once the PDS is up.
  .extend('entrywaySocket', { scope: 'file' }, async ({}, { onCleanup }) => {
    const socket = await ReservedPort.create()
    onCleanup(() => socket[Symbol.asyncDispose]())
    return socket
  })
  .extend('plc', { scope: 'file' }, async ({}, { onCleanup }) => {
    const plc = await TestPlc.create({})
    onCleanup(() => plc.close())
    return plc
  })
  .extend(
    'pds',
    { scope: 'file' },
    async ({ entrywayKeys, entrywaySocket, plc }, { onCleanup }) => {
      const { jwtSigningKey, plcRotationKey } = entrywayKeys
      const pds = await TestPds.create({
        entrywayUrl: entrywaySocket.url,
        entrywayDid: ENTRYWAY_DID,
        entrywayJwtVerifyKeyK256PublicKeyHex: jwtSigningKey.publicKeyStr('hex'),
        entrywayPlcRotationKey: plcRotationKey.did(),
        adminPassword: 'admin-pass',
        serviceHandleDomains: ['.test'],
        bskyAppViewUrl: undefined,
        bskyAppViewDid: undefined,
        didPlcUrl: plc.url,
        serviceDid: PDS_DID,
        inviteRequired: false,
      })
      onCleanup(() => pds.close())
      return pds
    },
  )
  // The PDS accounts migrate away from.
  .extend('oldPds', { scope: 'file' }, async ({ plc }, { onCleanup }) => {
    const oldPds = await TestPds.create({
      didPlcUrl: plc.url,
      inviteRequired: false,
    })
    onCleanup(() => oldPds.close())
    mockNetworkUtilities(oldPds)
    return oldPds
  })
  // Both the PDS and the entryway resolve identities through the entryway.
  .extend(
    'entryway',
    { scope: 'file', auto: true },
    async ({ entrywayKeys, entrywaySocket, plc, pds }, { onCleanup }) => {
      const { jwtSigningKey, plcRotationKey } = entrywayKeys
      const entryway = await MockEntryway.create({
        socket: entrywaySocket,
        serviceDid: ENTRYWAY_DID,
        plcUrl: plc.url,
        pdsUrl: pds.url,
        pdsDid: PDS_DID,
        adminPassword: 'admin-pass',
        jwtSigningKey,
        plcRotationKey,
      })
      onCleanup(() => entryway.destroy())
      mockResolvers(pds.ctx.idResolver, pds, entryway.url)
      mockResolvers(entryway.idResolver, pds, entryway.url)
      return entryway
    },
  )
  // An account on the old PDS that the direct-call tests try to migrate in.
  .extend('bob', { scope: 'file' }, async ({ oldPds }) => {
    const { did } = await createOldAccount(oldPds, 'bob')
    // Addressed to the pds, so that it is rejected for its issuer rather than
    // its audience.
    const serviceJwt = await createServiceJwt({
      iss: did,
      aud: PDS_DID,
      lxm: com.atproto.server.createAccount.$lxm,
      keypair: await oldPds.ctx.actorStore.keypair(did),
    })
    return { did, serviceJwt }
  })

async function createOldAccount(oldPds: TestPds, name: string) {
  const agent = oldPds.getAgent()
  const res = await agent.createAccount({
    email: `${name}@test.com`,
    handle: `${name}.test`,
    password: `${name}-pass`,
  })
  return { agent, did: res.data.did as DidString }
}

describe('entryway account migration', () => {
  it('migrates a did:plc account in via the entryway', async ({
    pds,
    oldPds,
    entryway,
  }) => {
    const { agent: oldAgent, did } = await createOldAccount(oldPds, 'alice')
    for (let i = 0; i < 3; i++) {
      await oldAgent.com.atproto.repo.createRecord({
        repo: did,
        collection: 'app.bsky.feed.post',
        record: {
          $type: 'app.bsky.feed.post',
          text: `post ${i}`,
          createdAt: new Date().toISOString(),
        },
      })
    }

    const serviceAuth = await oldAgent.com.atproto.server.getServiceAuth({
      aud: ENTRYWAY_DID,
      lxm: com.atproto.server.createAccount.$lxm,
    })

    const entrywayAgent = new AtpAgent({ service: entryway.url })
    const created = await entrywayAgent.com.atproto.server.createAccount(
      {
        did,
        handle: 'alice.test',
        email: 'alice@test.com',
        password: 'alice-pass',
      },
      {
        encoding: 'application/json',
        headers: { authorization: `Bearer ${serviceAuth.data.token}` },
      },
    )
    expect(created.data.did).toEqual(did)
    const headers = SeedClient.getHeaders(created.data.accessJwt)
    const pdsAgent = pds.getAgent()

    const account = await pds.ctx.accountManager.getAccount(did, {
      includeDeactivated: true,
    })
    assert(account)
    expect(account.handle).toEqual('alice.test')
    expect(account.deactivatedAt).toBeTruthy()
    expect(entryway.getAccount(did)?.email).toEqual('alice@test.com')

    const status1 = await pdsAgent.com.atproto.server.checkAccountStatus(
      undefined,
      { headers },
    )
    expect(status1.data).toMatchObject({ activated: false, validDid: false })

    const repo = await oldAgent.com.atproto.sync.getRepo({ did })
    await pdsAgent.com.atproto.repo.importRepo(repo.data, {
      encoding: 'application/vnd.ipld.car',
      headers,
    })

    const kemKey = await pds.ctx.actorStore.kemKeypair(did)
    assert(kemKey)
    const creds =
      await pdsAgent.com.atproto.identity.getRecommendedDidCredentials(
        undefined,
        { headers },
      )
    expect(creds.data.rotationKeys).toContain(entryway.plcRotationKey.did())
    expect(creds.data.verificationMethods).toMatchObject({
      atproto_kem: kemKey.did(),
    })

    using sendPlcOperationMock = vi.spyOn(oldPds.ctx.mailer, 'sendPlcOperation')
    await oldAgent.com.atproto.identity.requestPlcOperationSignature()
    expect(sendPlcOperationMock).toHaveBeenCalledOnce()
    const [{ token }] = sendPlcOperationMock.mock.lastCall!
    const signed = await oldAgent.com.atproto.identity.signPlcOperation({
      token,
      ...creds.data,
    })
    await pdsAgent.com.atproto.identity.submitPlcOperation(
      { operation: signed.data.operation },
      { encoding: 'application/json', headers },
    )
    const plcData = await pds.ctx.plcClient.getDocumentData(did)
    expect(plcData.verificationMethods['atproto_kem']).toEqual(kemKey.did())

    await pdsAgent.com.atproto.server.activateAccount(undefined, { headers })

    const status2 = await pdsAgent.com.atproto.server.checkAccountStatus(
      undefined,
      { headers },
    )
    expect(status2.data).toMatchObject({
      activated: true,
      validDid: true,
      indexedRecords: 3,
    })
  })

  it('migrates a did:web account in via the entryway', async ({
    pds,
    entryway,
  }) => {
    const webKey = await Secp256k1Keypair.create()
    const webDid = 'did:web:alice.example.com'
    const webDoc: DidDocument = {
      id: webDid,
      alsoKnownAs: ['at://alice.example.com'],
      verificationMethod: [
        {
          id: '#atproto',
          type: 'Multikey',
          controller: webDid,
          publicKeyMultibase: webKey.did().slice('did:key:'.length),
        },
      ],
      service: [
        {
          id: '#atproto_pds',
          type: 'AtprotoPersonalDataServer',
          serviceEndpoint: 'https://old.example.com',
        },
      ],
    }
    const resolveWeb = async (did: string) => (did === webDid ? webDoc : null)
    const pdsWebResolver = pds.ctx.idResolver.did.methods.get('web')
    const entrywayWebResolver = entryway.idResolver.did.methods.get('web')
    assert(pdsWebResolver && entrywayWebResolver)
    using pdsWebSpy = vi
      .spyOn(pdsWebResolver, 'resolveNoCheck')
      .mockImplementation(resolveWeb)
    using entrywayWebSpy = vi
      .spyOn(entrywayWebResolver, 'resolveNoCheck')
      .mockImplementation(resolveWeb)

    const serviceJwt = await createServiceJwt({
      iss: webDid,
      aud: ENTRYWAY_DID,
      lxm: com.atproto.server.createAccount.$lxm,
      keypair: webKey,
    })

    const entrywayAgent = new AtpAgent({ service: entryway.url })
    const created = await entrywayAgent.com.atproto.server.createAccount(
      {
        did: webDid,
        handle: 'alice.example.com',
        email: 'alice-web@test.com',
        password: 'alice-web-pass',
      },
      {
        encoding: 'application/json',
        headers: { authorization: `Bearer ${serviceJwt}` },
      },
    )
    const headers = SeedClient.getHeaders(created.data.accessJwt)
    const pdsAgent = pds.getAgent()

    const account = await pds.ctx.accountManager.getAccount(webDid, {
      includeDeactivated: true,
    })
    assert(account)
    expect(account.deactivatedAt).toBeTruthy()

    // Cannot activate while the did doc still points at the old host
    await expect(
      pdsAgent.com.atproto.server.activateAccount(undefined, { headers }),
    ).rejects.toThrow()
    const status1 = await pdsAgent.com.atproto.server.checkAccountStatus(
      undefined,
      { headers },
    )
    expect(status1.data).toMatchObject({ activated: false, validDid: false })

    const creds =
      await pdsAgent.com.atproto.identity.getRecommendedDidCredentials(
        undefined,
        { headers },
      )
    expect(creds.data.rotationKeys).toBeUndefined()
    const newSigningKey = (
      creds.data.verificationMethods as { atproto: string }
    ).atproto

    // The user updates their did:web document themselves
    webDoc.verificationMethod![0].publicKeyMultibase = newSigningKey.slice(
      'did:key:'.length,
    )
    webDoc.service![0].serviceEndpoint = pds.ctx.cfg.service.publicUrl

    await pdsAgent.com.atproto.server.activateAccount(undefined, { headers })

    const status2 = await pdsAgent.com.atproto.server.checkAccountStatus(
      undefined,
      { headers },
    )
    expect(status2.data).toMatchObject({ activated: true, validDid: true })
    expect(pdsWebSpy).toHaveBeenCalled()
    expect(entrywayWebSpy).toHaveBeenCalled()
  })

  describe('direct calls to the pds', () => {
    const entrywayHeaders = async (jwtSigningKey: Secp256k1Keypair) => {
      const { headers } = await createServiceAuthHeaders({
        iss: ENTRYWAY_DID,
        aud: PDS_DID,
        lxm: com.atproto.server.createAccount.$lxm,
        keypair: jwtSigningKey,
      })
      return headers
    }

    it('rejects a migration authenticated only by the user', async ({
      pds,
      bob,
    }) => {
      await expect(
        pds.getAgent().com.atproto.server.createAccount(
          { did: bob.did, handle: 'bob.test' },
          {
            encoding: 'application/json',
            headers: { authorization: `Bearer ${bob.serviceJwt}` },
          },
        ),
      ).rejects.toMatchObject({ status: 401, error: 'UntrustedIss' })
    })

    it('rejects a migration authenticated by the admin password', async ({
      pds,
      bob,
    }) => {
      await expect(
        pds
          .getAgent()
          .com.atproto.server.createAccount(
            { did: bob.did, handle: 'bob.test' },
            { encoding: 'application/json', headers: pds.adminAuthHeaders() },
          ),
      ).rejects.toMatchObject({ status: 401 })
    })

    it('rejects an unauthenticated migration', async ({ pds, bob }) => {
      await expect(
        pds.getAgent().com.atproto.server.createAccount({
          did: bob.did,
          handle: 'bob.test',
        }),
      ).rejects.toThrow('entryway service auth')
    })

    it('rejects account creation without a did', async ({ pds }) => {
      await expect(
        pds.getAgent().com.atproto.server.createAccount({ handle: 'bob.test' }),
      ).rejects.toThrow('entryway pds requires bringing a DID')
    })

    it('rejects a migration to a taken handle', async ({
      pds,
      entryway,
      entrywayKeys,
      bob,
    }) => {
      const entrywayAgent = new AtpAgent({ service: entryway.url })
      await entrywayAgent.com.atproto.server.createAccount({
        email: 'taken@test.com',
        handle: 'taken.test',
        password: 'taken-pass',
      })
      await expect(
        pds.getAgent().com.atproto.server.createAccount(
          { did: bob.did, handle: 'taken.test' },
          {
            encoding: 'application/json',
            headers: await entrywayHeaders(entrywayKeys.jwtSigningKey),
          },
        ),
      ).rejects.toMatchObject({ error: 'HandleNotAvailable' })
    })
  })
})
