import { rm } from 'node:fs/promises'
import { createOp } from '@did-plc/lib'
import { describe, expect, test, vi } from 'vitest'
import { AtpAgent } from '@atproto/api'
import { wait } from '@atproto/common'
import { P256Keypair, Secp256k1Keypair } from '@atproto/crypto'
import { ReservedPort, TestPds, TestPlc, mockResolvers } from '@atproto/dev-env'
import { Client } from '@atproto/lex'
import {
  type DidString,
  type HandleString,
  currentDatetimeString,
} from '@atproto/syntax'
import { com, internal } from '../src/lexicons/index.js'
import { trackStats } from '../src/spaces-migration/progress.js'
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
  .extend(
    'entryway',
    { scope: 'file' },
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
  // Accounts created through the entryway, and the PDS's view of them.
  .extend('ews', { scope: 'file' }, ({ pds, entryway }) => {
    const entrywayAgent = new AtpAgent({ service: entryway.url })
    const client = new Client({ service: pds.url })

    let counter = 0
    const createAccount = async (opts: { includeKemKey?: boolean } = {}) => {
      entryway.includeKemKey = opts.includeKemKey ?? true
      const n = counter++
      const res = await entrywayAgent.com.atproto.server.createAccount({
        email: `ews${n}@test.com`,
        handle: `ews${n}.test`,
        password: 'hunter2',
      })
      return res.data.did as DidString
    }

    const row = (did: DidString) => pds.ctx.spacesMigration.progress.get(did)

    const publishedKem = async (did: DidString) => {
      const { verificationMethods } =
        await pds.ctx.plcClient.getDocumentData(did)
      return verificationMethods.atproto_kem
    }

    const heldKem = async (did: DidString) =>
      (await pds.ctx.actorStore.kemKeypair(did))?.did()

    const state = (did: DidString) =>
      pds.ctx.spacesMigration.progress.recordedKemKeyState(did)

    const check = (did: DidString) =>
      client.call(
        internal.pds.checkSpacesMigration,
        { did },
        { headers: pds.adminAuthHeaders() },
      )

    return {
      client,
      createAccount,
      row,
      publishedKem,
      heldKem,
      state,
      check,
    }
  })
  // A PDS without an entryway.
  .extend(
    'standalonePds',
    { scope: 'file' },
    async ({ plc }, { onCleanup }) => {
      const pds = await TestPds.create({
        didPlcUrl: plc.url,
        // Nowhere to proxy an unregistered method to
        bskyAppViewUrl: undefined,
        bskyAppViewDid: undefined,
        // Only the endpoints under test may touch the record
        spacesMigration: 'disabled',
      })
      onCleanup(() => pds.close())
      return pds
    },
  )

describe('entryway spaces migration', () => {
  it.afterEach(({ entryway }) => {
    entryway.includeKemKey = true
  })

  it('creates entryway accounts with a reserved, published kem key', async ({
    pds,
    ews: { createAccount, row, publishedKem, heldKem },
  }) => {
    using reserve = vi.spyOn(pds.ctx.actorStore, 'reserveKemKeypair')
    const did = await createAccount()

    expect(reserve).toHaveBeenCalledTimes(1)
    const reserved = await reserve.mock.results[0].value
    expect(await heldKem(did)).toBe(reserved)
    expect(await publishedKem(did)).toBe(reserved)
    expect(
      await pds.ctx.spacesMigration.progress.recordedKemKeyState(did),
    ).toBe('published')
    expect(await row(did)).toBeUndefined()
    // The reservation is cleared once the account holds the key
    expect(
      await pds.ctx.actorStore.getReservedKemKeypair(reserved as string),
    ).toBeUndefined()
  })

  it('creates entryway accounts whose genesis op omits the kem key', async ({
    ews: { createAccount, row, publishedKem, heldKem },
  }) => {
    const did = await createAccount({ includeKemKey: false })

    expect(await publishedKem(did)).toBeUndefined()
    expect(await heldKem(did)).toEqual(expect.any(String))
    expect(await row(did)).toMatchObject({
      kemPublishedAt: null,
      unpublishableReason: null,
    })
  })

  it('rejects a genesis op with an unreserved kem key', async ({
    pds,
    entrywayKeys: { plcRotationKey },
    ews: { client },
  }) => {
    const { signingKey } = await client.call(
      com.atproto.server.reserveSigningKey,
      {},
    )
    const handle = 'ewsunreserved.test' as HandleString
    const attempt = async (kemKey: string, rejection: object) => {
      const { did, op } = await createOp({
        signingKey,
        kemKey,
        rotationKeys: [plcRotationKey.did()],
        handle,
        pds: pds.ctx.cfg.service.publicUrl,
        signer: plcRotationKey,
      })
      await expect(
        client.call(com.atproto.server.createAccount, {
          did: did as DidString,
          handle,
          plcOp: op,
        }),
      ).rejects.toMatchObject(rejection)
      expect(await pds.ctx.actorStore.exists(did)).toBe(false)
    }

    await attempt((await P256Keypair.create()).did(), {
      error: 'IncorrectKemKey',
      message: 'Unknown KEM key',
    })
    // Reservations are looked up by path: a key that isn't a did:key must
    // never reach that lookup
    await attempt('did:key:../../key', { error: 'IncompatibleDidDoc' })
  })

  it('keeps a kem key reservation through a failed create', async ({
    pds,
    entrywayKeys: { plcRotationKey },
    ews: { client, publishedKem, heldKem },
  }) => {
    const { signingKey } = await client.call(
      com.atproto.server.reserveSigningKey,
      {},
    )
    const { kemKey } = await client.call(com.atproto.server.reserveKemKey, {})
    const handle = 'ewsretry.test' as HandleString
    const { did, op } = await createOp({
      signingKey,
      kemKey,
      rotationKeys: [plcRotationKey.did()],
      handle,
      pds: pds.ctx.cfg.service.publicUrl,
      signer: plcRotationKey,
    })
    const input = { did: did as DidString, handle, plcOp: op }
    const reserved = async () =>
      (await pds.ctx.actorStore.getReservedKemKeypair(kemKey))?.did()

    // Fails past validation, after the reservation was looked up
    {
      using transact = vi
        .spyOn(pds.ctx.actorStore, 'transact')
        .mockRejectedValueOnce(new Error('disk full'))
      await expect(
        client.call(com.atproto.server.createAccount, input),
      ).rejects.toMatchObject({ error: 'InternalServerError' })
      expect(transact).toHaveBeenCalledTimes(1)
    }
    expect(await pds.ctx.actorStore.exists(did)).toBe(false)
    expect(await reserved()).toBe(kemKey)

    // The entryway retries with the same genesis op
    const res = await client.call(com.atproto.server.createAccount, input)
    expect(res.did).toBe(did)
    expect(await heldKem(did as DidString)).toBe(kemKey)
    expect(await publishedKem(did as DidString)).toBe(kemKey)
    expect(await reserved()).toBeUndefined()
  })

  it('prepares and completes an account for the entryway', async ({
    pds,
    entryway,
    ews: { createAccount, row, publishedKem, heldKem, state, check },
  }) => {
    const did = await createAccount({ includeKemKey: false })
    // As left by the release before spaces: no kem key on disk
    const { kemKeyLocation } = await pds.ctx.actorStore.getLocation(did)
    await rm(kemKeyLocation)
    // And a row whose store sweep hasn't run, though the store is migrated
    const { db } = pds.ctx.accountManager
    await trackStats(db, [did], (txn) =>
      txn.db
        .updateTable('spaces_migration')
        .set({ storeMigratedAt: null })
        .where('did', '=', did)
        .execute(),
    )
    expect(await row(did)).toMatchObject({ storeMigratedAt: null })
    expect(await state(did)).toBe('pending')
    using sequenceIdentity = vi.spyOn(pds.ctx.sequencer, 'sequenceIdentity')

    const kemKey = await entryway.publishKemKey(did)

    expect(await heldKem(did)).toBe(kemKey)
    expect(await publishedKem(did)).toBe(kemKey)
    expect(sequenceIdentity).toHaveBeenCalledWith(did)
    // Completing settles the unswept row without waiting for the sweep
    expect(await state(did)).toBe('published')
    expect(await row(did)).toBeUndefined()
    const checked = await check(did)
    expect(checked.recordedKemKeyState).toBe('published')
  })

  it('refuses to complete before the key is published', async ({
    pds,
    entryway,
    ews: { createAccount, row, heldKem },
  }) => {
    const did = await createAccount({ includeKemKey: false })
    using sequenceIdentity = vi.spyOn(pds.ctx.sequencer, 'sequenceIdentity')

    const prepared = await entryway.prepareSpacesMigration(did)
    const signingKey = await pds.ctx.actorStore.keypair(did)
    expect(prepared).toEqual({
      kemKey: await heldKem(did),
      signingKey: signingKey.did(),
    })
    await expect(entryway.completeSpacesMigration(did)).rejects.toMatchObject({
      error: 'KemKeyNotPublished',
      message: 'KEM key not published',
    })

    expect(sequenceIdentity).not.toHaveBeenCalled()
    expect((await row(did))?.kemPublishedAt).toBeNull()
  })

  it('never publishes from the pds in entryway mode', async ({
    pds,
    ews: { createAccount, row },
  }) => {
    const did = await createAccount({ includeKemKey: false })
    const { publisher } = pds.ctx.spacesMigration
    expect(publisher.state).toBe('entryway')

    publisher.start()
    publisher.wake()
    await wait(200)

    expect(publisher.state).toBe('entryway')
    expect(await pds.ctx.plcClient.getOperationLog(did)).toHaveLength(1)
    expect((await row(did))?.kemPublishedAt).toBeNull()
  })

  it('check re-queues an account whose published key was dropped', async ({
    pds,
    entrywayKeys: { plcRotationKey },
    ews: { createAccount, row, heldKem, state, check },
  }) => {
    const did = await createAccount()
    const kemKey = await heldKem(did)
    expect(await state(did)).toBe('published')
    await pds.ctx.plcClient.updateData(did, plcRotationKey, (op) => {
      const { atproto_kem: _, ...verificationMethods } = op.verificationMethods
      return { ...op, verificationMethods }
    })
    const opsBefore = await pds.ctx.plcClient.getOperationLog(did)
    using sequenceIdentity = vi.spyOn(pds.ctx.sequencer, 'sequenceIdentity')

    const res = await check(did)

    expect(res).toEqual({
      did,
      storeMigrated: true,
      kemKey,
      kemPublished: false,
      recordedKemKeyState: 'pending',
    })
    expect(await row(did)).toMatchObject({
      kemPublishedAt: null,
      unpublishableReason: null,
    })
    // Re-queued: due now
    const requeued = (await row(did))?.nextAttemptAt
    expect(requeued != null && requeued <= currentDatetimeString()).toBe(true)
    expect(await pds.ctx.plcClient.getOperationLog(did)).toEqual(opsBefore)
    expect(sequenceIdentity).not.toHaveBeenCalled()
  })

  it('check records a doc naming another signing key', async ({
    pds,
    entrywayKeys: { plcRotationKey },
    ews: { createAccount, check },
  }) => {
    const did = await createAccount()
    const otherKey = await Secp256k1Keypair.create()
    await pds.ctx.plcClient.updateData(did, plcRotationKey, (op) => {
      const { atproto_kem: _, ...verificationMethods } = op.verificationMethods
      return {
        ...op,
        verificationMethods: {
          ...verificationMethods,
          atproto: otherKey.did(),
        },
      }
    })

    const res = await check(did)

    expect(res).toMatchObject({
      kemPublished: false,
      unpublishableReason: 'signing-key-not-held',
      recordedKemKeyState: 'signing-key-not-held',
    })
  })

  it('check leaves a correctly recorded published key alone', async ({
    ews: { createAccount, row, state, check },
  }) => {
    const did = await createAccount()
    expect(await state(did)).toBe('published')

    const res = await check(did)

    expect(res).toMatchObject({
      kemPublished: true,
      recordedKemKeyState: 'published',
    })
    expect(await state(did)).toBe('published')
    expect(await row(did)).toBeUndefined()
  })

  it('check records a key the owner published themselves', async ({
    pds,
    ews: { row, state, check },
  }) => {
    const did = 'did:web:ewsweb.test' as DidString
    const signingKey = await Secp256k1Keypair.create({ exportable: true })
    const kemKey = await P256Keypair.create({ exportable: true })
    await pds.ctx.actorStore.create(did, signingKey, kemKey)
    const commit = await pds.ctx.actorStore.transact(did, (txn) =>
      txn.repo.createRepo([]),
    )
    await pds.ctx.accountManager.createAccount({
      did,
      handle: 'ewsweb.test' as HandleString,
      repoCid: commit.cid,
      repoRev: commit.rev,
    })
    await pds.ctx.spacesMigration.progress.recordChecked(did, {
      published: false,
      unpublishableReason: 'did-web',
      storeMigrated: true,
    })
    using resolve = vi
      .spyOn(pds.ctx.idResolver.did, 'resolve')
      .mockImplementation(async () => ({
        '@context': [],
        id: did,
        verificationMethod: [
          {
            id: `${did}#atproto_kem`,
            type: 'Multikey',
            controller: did,
            publicKeyMultibase: kemKey.did().replace('did:key:', ''),
          },
        ],
      }))
    using sequenceIdentity = vi.spyOn(pds.ctx.sequencer, 'sequenceIdentity')

    const res = await check(did)

    expect(resolve).toHaveBeenCalledWith(did, true)
    expect(res).toEqual({
      did,
      storeMigrated: true,
      kemKey: kemKey.did(),
      kemPublished: true,
      recordedKemKeyState: 'published',
    })
    expect(await state(did)).toBe('published')
    expect(await row(did)).toBeUndefined()
    expect(sequenceIdentity).not.toHaveBeenCalled()
  })

  it('check requires admin auth', async ({
    ews: { client, createAccount },
  }) => {
    const did = await createAccount()
    await expect(
      client.call(internal.pds.checkSpacesMigration, { did }),
    ).rejects.toMatchObject({ error: 'AuthenticationRequired' })
    const badAuth = Buffer.from('admin:wrong').toString('base64')
    await expect(
      client.call(
        internal.pds.checkSpacesMigration,
        { did },
        { headers: { authorization: `Basic ${badAuth}` } },
      ),
    ).rejects.toMatchObject({ error: 'AuthenticationRequired' })
  })

  it('prepare and complete require admin or entryway auth', async ({
    ews: { client, createAccount },
  }) => {
    const did = await createAccount({ includeKemKey: false })
    await expect(
      client.call(internal.pds.prepareSpacesMigration, { did }),
    ).rejects.toMatchObject({ error: 'AuthenticationRequired' })
    await expect(
      client.call(internal.pds.completeSpacesMigration, { did }),
    ).rejects.toMatchObject({ error: 'AuthenticationRequired' })
  })

  it('prepare refuses an account it does not host', async ({
    entryway,
    ews: { check },
  }) => {
    const did = 'did:plc:ewsnotfound0000000000000' as DidString
    await expect(entryway.prepareSpacesMigration(did)).rejects.toMatchObject({
      error: 'NotFound',
    })
    await expect(check(did)).rejects.toMatchObject({ error: 'NotFound' })
  })
})

describe('spaces migration endpoints without an entryway', () => {
  it('does not expose the entryway endpoints', async ({
    standalonePds: pds,
  }) => {
    const client = new Client({ service: pds.url })
    const { did, accessJwt } = await client.call(
      com.atproto.server.createAccount,
      {
        email: 'ewsnotexposed@test.com',
        handle: 'ewsnotexposed.test',
        password: 'hunter2',
      },
    )
    // An unregistered method falls through to the proxy, which serves a user
    // nothing for it. A registered one would refuse the user's token.
    const headers = { authorization: `Bearer ${accessJwt}` }
    const notServed = (nsid: string) => ({
      error: 'InvalidRequest',
      message: `No service configured for ${nsid}`,
    })
    await expect(
      client.call(internal.pds.prepareSpacesMigration, { did }, { headers }),
    ).rejects.toMatchObject(notServed(internal.pds.prepareSpacesMigration.$lxm))
    await expect(
      client.call(internal.pds.completeSpacesMigration, { did }, { headers }),
    ).rejects.toMatchObject(
      notServed(internal.pds.completeSpacesMigration.$lxm),
    )
  })

  it('checks accounts with admin auth', async ({ standalonePds: pds }) => {
    const client = new Client({ service: pds.url })
    const { did } = await client.call(com.atproto.server.createAccount, {
      email: 'ewsnoentryway@test.com',
      handle: 'ewsnoentryway.test',
      password: 'hunter2',
    })
    const res = await client.call(
      internal.pds.checkSpacesMigration,
      { did },
      { headers: pds.adminAuthHeaders() },
    )
    expect(res).toEqual({
      did,
      storeMigrated: true,
      kemKey: (await pds.ctx.actorStore.kemKeypair(did))?.did(),
      kemPublished: true,
      recordedKemKeyState: 'published',
    })
    await expect(
      client.call(internal.pds.checkSpacesMigration, { did }),
    ).rejects.toMatchObject({ error: 'AuthenticationRequired' })
  })
})
