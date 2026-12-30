import * as plcLib from '@did-plc/lib'
import { request } from 'undici'
import { assert, describe, expect, test } from 'vitest'
import { AtpAgent } from '@atproto/api'
import { P256Keypair, Secp256k1Keypair } from '@atproto/crypto'
import {
  ReservedPort,
  SeedClient,
  TestPds,
  TestPlc,
  mockResolvers,
} from '@atproto/dev-env'
import { isDidString } from '@atproto/lex'
import type { DidString, HandleString } from '@atproto/syntax'
import { MockEntryway } from './entryway-mock.js'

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
        entrywayDid: 'did:example:entryway',
        entrywayJwtVerifyKeyK256PublicKeyHex: jwtSigningKey.publicKeyStr('hex'),
        entrywayPlcRotationKey: plcRotationKey.did(),
        adminPassword: 'admin-pass',
        // matches the entryway's handle domains, which it makes resolvable
        serviceHandleDomains: ['.test'],
        bskyAppViewUrl: undefined,
        bskyAppViewDid: undefined,
        didPlcUrl: plc.url,
        serviceDid: 'did:example:pds',
        inviteRequired: false,
      })
      onCleanup(() => pds.close())
      return pds
    },
  )
  // The entryway, which both services resolve identities through: every test
  // relies on it, hence `auto`.
  .extend(
    'entryway',
    { scope: 'file', auto: true },
    async ({ entrywayKeys, entrywaySocket, plc, pds }, { onCleanup }) => {
      const { jwtSigningKey, plcRotationKey } = entrywayKeys
      const entryway = await MockEntryway.create({
        socket: entrywaySocket,
        serviceDid: 'did:example:entryway',
        plcUrl: plc.url,
        pdsUrl: pds.url,
        pdsDid: 'did:example:pds',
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
  // The account the first test creates, for the tests after it.
  .extend(
    'session',
    { scope: 'file' },
    () => ({}) as { alice: DidString; accessToken: string },
  )

describe('entryway', () => {
  it('creates account.', async ({ pds, entryway, session }) => {
    const entrywayAgent = new AtpAgent({ service: entryway.url })
    const res = await entrywayAgent.api.com.atproto.server.createAccount({
      email: 'alice@test.com',
      handle: 'alice.test',
      password: 'test123',
    })

    assert(isDidString(res.data.did), 'Account DID is not a valid DidString')

    session.alice = res.data.did
    session.accessToken = res.data.accessJwt

    const account = await pds.ctx.accountManager.getAccount(session.alice)
    expect(account?.did).toEqual(session.alice)
    expect(account?.handle).toEqual('alice.test')
  })

  it('publishes the reserved KEM key.', async ({ pds, session: { alice } }) => {
    const kemKey = await pds.ctx.actorStore.kemKeypair(alice)
    assert(kemKey)
    const data = await pds.ctx.plcClient.getDocumentData(alice)
    expect(data.verificationMethods['atproto_kem']).toEqual(kemKey.did())
    await expect(
      pds.ctx.actorStore.getReservedKemKeypair(kemKey.did()),
    ).resolves.toBeUndefined()
  })

  it('auths with both services.', async ({
    pds,
    entryway,
    session: { accessToken },
  }) => {
    const pdsAgent = pds.getAgent()
    const entrywayAgent = new AtpAgent({ service: entryway.url })
    const entrywaySession =
      await entrywayAgent.api.com.atproto.server.getSession(undefined, {
        headers: SeedClient.getHeaders(accessToken),
      })
    const pdsSession = await pdsAgent.api.com.atproto.server.getSession(
      undefined,
      { headers: SeedClient.getHeaders(accessToken) },
    )
    expect(entrywaySession.data).toEqual(pdsSession.data)
  })

  it('updates handle from pds.', async ({
    pds,
    entryway,
    session: { alice, accessToken },
  }) => {
    const pdsAgent = pds.getAgent()
    await pdsAgent.api.com.atproto.identity.updateHandle(
      { handle: 'alice2.test' },
      {
        headers: SeedClient.getHeaders(accessToken),
        encoding: 'application/json',
      },
    )
    const doc = await pds.ctx.idResolver.did.resolve(alice)
    const handleToDid = await pds.ctx.idResolver.handle.resolve('alice2.test')
    const accountFromPds = await pds.ctx.accountManager.getAccount(alice)
    const accountFromEntryway = entryway.getAccount(alice)
    expect(doc?.alsoKnownAs).toEqual(['at://alice2.test'])
    expect(handleToDid).toEqual(alice)
    expect(accountFromPds?.handle).toEqual('alice2.test')
    expect(accountFromEntryway?.handle).toEqual('alice2.test')
  })

  it('updates handle from entryway.', async ({
    pds,
    entryway,
    session: { alice },
  }) => {
    const entrywayAgent = new AtpAgent({ service: entryway.url })
    await entrywayAgent.api.com.atproto.identity.updateHandle(
      { handle: 'alice3.test' },
      await pds.ctx.serviceAuthHeaders(
        alice,
        'did:example:entryway',
        'com.atproto.identity.updateHandle',
      ),
    )
    const doc = await entryway.idResolver.did.resolve(alice)
    const handleToDid = await entryway.idResolver.handle.resolve('alice3.test')
    const accountFromPds = await pds.ctx.accountManager.getAccount(alice)
    const accountFromEntryway = entryway.getAccount(alice)
    expect(doc?.alsoKnownAs).toEqual(['at://alice3.test'])
    expect(handleToDid).toEqual(alice)
    expect(accountFromPds?.handle).toEqual('alice3.test')
    expect(accountFromEntryway?.handle).toEqual('alice3.test')
  })

  it('resolves handle of local account via entryway.', async ({
    pds,
    session: { alice },
  }) => {
    const pdsAgent = pds.getAgent()
    const res = await pdsAgent.api.com.atproto.identity.resolveHandle({
      handle: 'alice3.test',
    })
    expect(res.data.did).toEqual(alice)
  })

  it('does not resolve handle from local account store.', async ({
    pds,
    session: { alice },
  }) => {
    const pdsAgent = pds.getAgent()
    // known locally but not by the entryway, e.g. local state that diverged
    await pds.ctx.accountManager.updateAccountHandle(
      alice,
      'alice-diverged.test' as HandleString,
    )
    try {
      const attempt = pdsAgent.api.com.atproto.identity.resolveHandle({
        handle: 'alice-diverged.test',
      })
      await expect(attempt).rejects.toThrow('Unable to resolve handle')
    } finally {
      await pds.ctx.accountManager.updateAccountHandle(
        alice,
        'alice3.test' as HandleString,
      )
    }
  })

  it('resolves handle of account behind entryway on another pds.', async ({
    pds,
    entryway,
  }) => {
    const pdsAgent = pds.getAgent()
    entryway.addAccount({
      did: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa' as DidString,
      handle: 'sibling.test' as HandleString,
    })
    const res = await pdsAgent.api.com.atproto.identity.resolveHandle({
      handle: 'sibling.test',
    })
    expect(res.data.did).toEqual('did:plc:aaaaaaaaaaaaaaaaaaaaaaaa')
  })

  it('fails to resolve unknown handle on service domain.', async ({ pds }) => {
    const pdsAgent = pds.getAgent()
    const attempt = pdsAgent.api.com.atproto.identity.resolveHandle({
      handle: 'nonexistent.test',
    })
    await expect(attempt).rejects.toThrow('Unable to resolve handle')
  })

  it('defers handle resolution over well-known to entryway.', async ({
    pds,
    entryway,
    session: { alice },
  }) => {
    const resPds = await request(new URL('/.well-known/atproto-did', pds.url), {
      headers: { host: 'alice3.test' },
    })
    expect(resPds.statusCode).toEqual(404)
    await resPds.body.dump()

    const resEntryway = await request(
      new URL('/.well-known/atproto-did', entryway.url),
      { headers: { host: 'alice3.test' } },
    )
    expect(resEntryway.statusCode).toEqual(200)
    await expect(resEntryway.body.text()).resolves.toEqual(alice)
  })

  it('does not allow bringing own op to account creation.', async ({
    pds,
    entryway,
  }) => {
    const pdsAgent = pds.getAgent()
    const {
      data: { signingKey },
    } = await pdsAgent.api.com.atproto.server.reserveSigningKey({})
    const rotationKey = await Secp256k1Keypair.create()
    const plcCreate = await plcLib.createOp({
      signingKey,
      rotationKeys: [rotationKey.did(), entryway.plcRotationKey.did()],
      handle: 'weirdalice.test',
      pds: pds.ctx.cfg.service.publicUrl,
      signer: rotationKey,
    })
    const tryCreateAccount = pdsAgent.api.com.atproto.server.createAccount({
      did: plcCreate.did,
      plcOp: plcCreate.op,
      handle: 'weirdalice.test',
    })
    await expect(tryCreateAccount).rejects.toThrow('invalid plc operation')
  })

  it('creates an account from an op without a KEM key.', async ({
    pds,
    entryway,
  }) => {
    const pdsAgent = pds.getAgent()
    const {
      data: { signingKey },
    } = await pdsAgent.api.com.atproto.server.reserveSigningKey({})
    const plcCreate = await plcLib.createOp({
      signingKey,
      rotationKeys: [entryway.plcRotationKey.did()],
      handle: 'no-kem.test',
      pds: pds.ctx.cfg.service.publicUrl,
      signer: entryway.plcRotationKey,
    })
    const res = await pdsAgent.api.com.atproto.server.createAccount({
      did: plcCreate.did,
      plcOp: plcCreate.op,
      handle: 'no-kem.test',
    })
    expect(res.data.did).toEqual(plcCreate.did)
    // the pds still holds a KEM key for the account, unpublished
    await expect(
      pds.ctx.actorStore.kemKeypair(plcCreate.did),
    ).resolves.toBeDefined()
  })

  it('rejects a KEM key that the pds did not reserve.', async ({
    pds,
    entryway,
  }) => {
    const pdsAgent = pds.getAgent()
    const {
      data: { signingKey },
    } = await pdsAgent.api.com.atproto.server.reserveSigningKey({})
    const kemKey = await P256Keypair.create()
    const plcCreate = await plcLib.createOp({
      signingKey,
      kemKey: kemKey.did(),
      rotationKeys: [entryway.plcRotationKey.did()],
      handle: 'unreserved-kem.test',
      pds: pds.ctx.cfg.service.publicUrl,
      signer: entryway.plcRotationKey,
    })
    const tryCreateAccount = pdsAgent.api.com.atproto.server.createAccount({
      did: plcCreate.did,
      plcOp: plcCreate.op,
      handle: 'unreserved-kem.test',
    })
    await expect(tryCreateAccount).rejects.toThrow('Unknown KEM key')
  })
})
