import { randomUUID } from 'node:crypto'
import * as plc from '@did-plc/lib'
import { describe, expect, test, vi } from 'vitest'
import { HOUR, wait } from '@atproto/common'
import { P256Keypair, Secp256k1Keypair } from '@atproto/crypto'
import { TestPds, TestPlc } from '@atproto/dev-env'
import {
  type DidString,
  type HandleString,
  currentDatetimeString,
  toDatetimeString,
} from '@atproto/syntax'
import type { AccountDb } from '../src/account-manager/db/index.js'
import type { AppContext } from '../src/context.js'
import {
  SpacesMigrationProgress,
  trackStats,
} from '../src/spaces-migration/progress.js'
import {
  PlcTimeoutError,
  publishAccount,
} from '../src/spaces-migration/publish.js'
import {
  SpacesMigrationPublisher,
  type SpacesMigrationPublisherOptions,
} from '../src/spaces-migration/publisher.js'

const it = test
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  .extend('plcServer', { scope: 'file' }, async ({}, { onCleanup }) => {
    const plcServer = await TestPlc.create({})
    onCleanup(() => plcServer.close())
    return plcServer
  })
  .extend('pds', { scope: 'file' }, async ({ plcServer }, { onCleanup }) => {
    const pds = await TestPds.create({
      didPlcUrl: plcServer.url,
      // Only the publishers under test may publish
      spacesMigration: 'disabled',
    })
    onCleanup(() => pds.close())
    return pds
  })
  .extend('publishing', { scope: 'file' }, ({ pds }) => {
    const ctx = pds.ctx as unknown as AppContext
    const db = ctx.accountManager.db
    const progress = new SpacesMigrationProgress(db)

    const publisher = (opts: Partial<SpacesMigrationPublisherOptions> = {}) => {
      const publisher = new SpacesMigrationPublisher(ctx, progress, {
        state: 'enabled',
        publishIntervalMs: 0,
        jitterWindowMs: 0,
        ...opts,
      })
      publisher.start()
      return publisher
    }

    const row = async (did: string) => {
      return db.db
        .selectFrom('spaces_migration')
        .selectAll()
        .where('did', '=', did as DidString)
        .executeTakeFirst()
    }

    // Test writes keep the stats up to date, as the code's writes do
    const tracked = <T>(
      dids: DidString[],
      write: (txn: AccountDb) => Promise<T>,
    ) => trackStats(db, dids, write)

    const recorded = (did: string) =>
      progress.recordedKemKeyState(did as DidString)

    const isPublished = async (did: string) =>
      (await recorded(did)) === 'published'

    const publishedKem = async (did: string) => {
      const { verificationMethods } = await ctx.plcClient.getDocumentData(did)
      return verificationMethods.atproto_kem
    }

    const kemDid = async (did: string) =>
      (await ctx.actorStore.kemKeypair(did))?.did()

    let counter = 0
    const createAccount = async () => {
      const n = counter++
      const res = await pds.getAgent().com.atproto.server.createAccount({
        email: `pub${n}@test.com`,
        handle: `pub${n}.test`,
        password: 'hunter2',
      })
      return res.data.did as DidString
    }

    const updatePlc = (
      did: string,
      fn: (op: plc.UnsignedOperation) => Omit<plc.UnsignedOperation, 'prev'>,
    ) => ctx.plcClient.updateData(did, ctx.plcRotationKey, fn)

    // An account as left by the release before spaces: no kem key in its DID
    // doc, and neither a settled state nor a progress row until seeded.
    const createPreSpacesAccount = async () => {
      const did = await createAccount()
      await updatePlc(did, (op) => {
        const { atproto_kem: _, ...verificationMethods } =
          op.verificationMethods
        return { ...op, verificationMethods }
      })
      await tracked([did], async (txn) => {
        await txn.db
          .updateTable('actor')
          .set({ kemKeyState: null })
          .where('did', '=', did)
          .execute()
        await txn.db
          .deleteFrom('spaces_migration')
          .where('did', '=', did)
          .execute()
      })
      await progress.seed()
      return did
    }

    const kemOps = async (did: string) => {
      const log = await ctx.plcClient.getAuditableLog(did)
      return log.filter(
        (entry) =>
          entry.operation.type === 'plc_operation' &&
          entry.operation.verificationMethods.atproto_kem !== undefined,
      )
    }

    return {
      ctx,
      db,
      progress,
      publisher,
      row,
      tracked,
      recorded,
      isPublished,
      publishedKem,
      kemDid,
      createAccount,
      updatePlc,
      createPreSpacesAccount,
      kemOps,
    }
  })

describe('spaces migration publisher', () => {
  it.beforeEach(async ({ publishing: { db, tracked } }) => {
    // Each test sees only its own unpublished accounts: park the others
    const unpublished = await db.db
      .selectFrom('spaces_migration')
      .select('did')
      .where('kemPublishedAt', 'is', null)
      .execute()
    await tracked(
      unpublished.map(({ did }) => did),
      (txn) =>
        txn.db
          .updateTable('spaces_migration')
          .set({ nextAttemptAt: null, priority: 0 })
          .where('kemPublishedAt', 'is', null)
          .execute(),
    )
    await db.db.deleteFrom('spaces_migration_state').execute()
  })

  const waitFor = async (check: () => Promise<boolean>, timeoutMs = 10_000) => {
    const deadline = Date.now() + timeoutMs
    while (!(await check())) {
      if (Date.now() > deadline) throw new Error('timed out')
      await wait(20)
    }
  }

  // A datetime at or before now; null is parked, never due
  const isDue = (at: string | null | undefined) =>
    typeof at === 'string' && at <= currentDatetimeString()

  it('records new accounts as already published', async ({
    pds,
    publishing: { ctx, publisher, row, recorded, createAccount },
  }) => {
    using sequenceIdentity = vi.spyOn(ctx.sequencer, 'sequenceIdentity')
    const did = await createAccount()
    // Born settled: no row for the workers to visit
    expect(await recorded(did)).toBe('published')
    expect(await row(did)).toBeUndefined()

    const oauthStore = (pds.ctx.oauthProvider as any).accountManager.store
    const account = await oauthStore.createAccount({
      locale: 'en',
      handle: 'puboauth.test',
      email: 'puboauth@test.com',
      password: 'hunter2hunter2',
    })
    expect(await recorded(account.did)).toBe('published')
    expect(await row(account.did)).toBeUndefined()

    await using _publisher = publisher()
    await waitFor(async () => _publisher.state === 'idle')
    expect(sequenceIdentity).not.toHaveBeenCalled()
    expect(await ctx.plcClient.getOperationLog(did)).toHaveLength(1)
    expect(await ctx.plcClient.getOperationLog(account.did)).toHaveLength(1)
  })

  it('publishes the kem key and sequences an identity event', async ({
    publishing: {
      ctx,
      publisher,
      row,
      isPublished,
      publishedKem,
      kemDid,
      createPreSpacesAccount,
    },
  }) => {
    const did = await createPreSpacesAccount()
    expect(await publishedKem(did)).toBeUndefined()
    using sequenceIdentity = vi.spyOn(ctx.sequencer, 'sequenceIdentity')

    await using _publisher = publisher()
    await waitFor(() => isPublished(did))

    expect(await publishedKem(did)).toBe(await kemDid(did))
    expect(sequenceIdentity).toHaveBeenCalledWith(did)
    const published = await row(did)
    expect(published).toMatchObject({
      unpublishableReason: null,
      attempts: 0,
      leaseOwner: null,
    })
  })

  it('creates a missing kem key before publishing it', async ({
    publishing: {
      ctx,
      publisher,
      isPublished,
      publishedKem,
      kemDid,
      createPreSpacesAccount,
    },
  }) => {
    const did = await createPreSpacesAccount()
    const { kemKeyLocation } = await ctx.actorStore.getLocation(did)
    const { rm } = await import('node:fs/promises')
    await rm(kemKeyLocation)

    await using _publisher = publisher()
    await waitFor(() => isPublished(did))

    const kem = await kemDid(did)
    expect(kem).toBeDefined()
    expect(await publishedKem(did)).toBe(kem)
  })

  it('marks did:web accounts unpublishable', async ({
    publishing: { ctx, progress, publisher, row, recorded },
  }) => {
    const did = 'did:web:pubweb.test' as DidString
    const signingKey = await Secp256k1Keypair.create({ exportable: true })
    const kemKey = await P256Keypair.create({ exportable: true })
    await ctx.actorStore.create(did, signingKey, kemKey)
    const commit = await ctx.actorStore.transact(did, (txn) =>
      txn.repo.createRepo([]),
    )
    await ctx.accountManager.createAccount({
      did,
      handle: 'pubweb.test' as HandleString,
      repoCid: commit.cid,
      repoRev: commit.rev,
    })
    await progress.seed()
    using resolve = vi
      .spyOn(ctx.idResolver.did, 'resolve')
      .mockImplementation(async () => ({
        '@context': [],
        id: did,
        verificationMethod: [
          {
            id: `${did}#atproto`,
            type: 'Multikey',
            controller: did,
            publicKeyMultibase: signingKey.did().replace('did:key:', ''),
          },
        ],
      }))

    await using _publisher = publisher()
    await waitFor(async () => (await recorded(did)) !== 'pending')

    expect(resolve).toHaveBeenCalledWith(did, true)
    // Final, its store born migrated: settled
    expect(await recorded(did)).toBe('did-web')
    expect(await row(did)).toBeUndefined()
  })

  it('records did:web accounts that published the key themselves', async ({
    publishing: { ctx, progress, publisher, row, isPublished },
  }) => {
    const did = 'did:web:pubwebself.test' as DidString
    const signingKey = await Secp256k1Keypair.create({ exportable: true })
    const kemKey = await P256Keypair.create({ exportable: true })
    await ctx.actorStore.create(did, signingKey, kemKey)
    const commit = await ctx.actorStore.transact(did, (txn) =>
      txn.repo.createRepo([]),
    )
    await ctx.accountManager.createAccount({
      did,
      handle: 'pubwebself.test' as HandleString,
      repoCid: commit.cid,
      repoRev: commit.rev,
    })
    await progress.seed()
    using _resolve = vi
      .spyOn(ctx.idResolver.did, 'resolve')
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
    using sequenceIdentity = vi.spyOn(ctx.sequencer, 'sequenceIdentity')

    await using _publisher = publisher()
    await waitFor(() => isPublished(did))

    expect(sequenceIdentity).toHaveBeenCalledWith(did)
    expect(await row(did)).toBeUndefined()
  })

  it('marks accounts whose rotation key was removed unpublishable', async ({
    publishing: { publisher, row, updatePlc, createPreSpacesAccount, kemOps },
  }) => {
    const did = await createPreSpacesAccount()
    const otherKey = await Secp256k1Keypair.create()
    await updatePlc(did, (op) => ({ ...op, rotationKeys: [otherKey.did()] }))

    await using _publisher = publisher()
    await waitFor(async () => (await row(did))?.unpublishableReason != null)

    expect((await row(did))?.unpublishableReason).toBe('rotation-key-not-held')
    expect(await kemOps(did)).toHaveLength(1) // genesis only
  })

  it('marks accounts whose doc names another signing key unpublishable', async ({
    publishing: { publisher, row, updatePlc, createPreSpacesAccount, kemOps },
  }) => {
    const did = await createPreSpacesAccount()
    const otherKey = await Secp256k1Keypair.create()
    await updatePlc(did, (op) => ({
      ...op,
      verificationMethods: {
        ...op.verificationMethods,
        atproto: otherKey.did(),
      },
    }))

    await using _publisher = publisher()
    await waitFor(async () => (await row(did))?.unpublishableReason != null)

    expect((await row(did))?.unpublishableReason).toBe('signing-key-not-held')
    expect(await kemOps(did)).toHaveLength(1) // genesis only
  })

  it('publishes for accounts whose doc names our signing key at another url', async ({
    publishing: {
      ctx,
      publisher,
      isPublished,
      publishedKem,
      updatePlc,
      createPreSpacesAccount,
    },
  }) => {
    const did = await createPreSpacesAccount()
    // e.g. an alias of this host
    await updatePlc(did, (op) => ({
      ...op,
      services: {
        ...op.services,
        atproto_pds: {
          type: 'AtprotoPersonalDataServer',
          endpoint: 'https://alias.test',
        },
      },
    }))

    await using _publisher = publisher()
    await waitFor(() => isPublished(did))

    expect(await publishedKem(did)).toBe(
      (await ctx.actorStore.kemKeypair(did))?.did(),
    )
  })

  it('marks tombstoned accounts unpublishable', async ({
    publishing: { ctx, publisher, row, createPreSpacesAccount },
  }) => {
    const did = await createPreSpacesAccount()
    await ctx.plcClient.tombstone(did, ctx.plcRotationKey)

    await using _publisher = publisher()
    await waitFor(async () => (await row(did))?.unpublishableReason != null)

    expect((await row(did))?.unpublishableReason).toBe('tombstoned')
  })

  it('deletes the rows of accounts whose store is gone', async ({
    publishing: { ctx, publisher, row, createPreSpacesAccount },
  }) => {
    const did = await createPreSpacesAccount()
    await ctx.actorStore.destroy(did)

    await using _publisher = publisher()
    await waitFor(async () => (await row(did)) === undefined)

    expect(await ctx.actorStore.kemKeypair(did)).toBeUndefined()
  })

  it('only sequences when a crash followed the plc update', async ({
    publishing: {
      ctx,
      publisher,
      row,
      tracked,
      isPublished,
      publishedKem,
      kemDid,
      createPreSpacesAccount,
      kemOps,
    },
  }) => {
    const did = await createPreSpacesAccount()
    using sequenceIdentity = vi
      .spyOn(ctx.sequencer, 'sequenceIdentity')
      .mockRejectedValueOnce(new Error('crash'))
    using updateData = vi.spyOn(ctx.plcClient, 'updateData')

    {
      await using _publisher = publisher()
      await waitFor(async () => (await row(did))?.attempts === 1)
    }
    expect(await publishedKem(did)).toBe(await kemDid(did))
    expect(await isPublished(did)).toBe(false)
    expect(updateData).toHaveBeenCalledTimes(1)

    // Retry now rather than after the backoff
    await tracked([did], (txn) =>
      txn.db
        .updateTable('spaces_migration')
        .set({ nextAttemptAt: currentDatetimeString() })
        .where('did', '=', did)
        .execute(),
    )
    await using _publisher = publisher()
    await waitFor(() => isPublished(did))

    expect(updateData).toHaveBeenCalledTimes(1)
    expect(sequenceIdentity).toHaveBeenCalledTimes(2)
    expect(await kemOps(did)).toHaveLength(2) // genesis and the publish
  })

  it('backs off the whole publisher on plc 429', async ({
    publishing: { ctx, publisher, row, createPreSpacesAccount },
  }) => {
    const did = await createPreSpacesAccount()
    using updateData = vi
      .spyOn(ctx.plcClient, 'updateData')
      .mockRejectedValue(
        new plc.PlcClientError(429, undefined, 'Too Many Requests'),
      )

    await using pub = publisher()
    await waitFor(async () => pub.state === 'backoff')

    expect(updateData).toHaveBeenCalledTimes(1)
    expect(await row(did)).toMatchObject({
      attempts: 0,
      lastError: null,
      leaseOwner: null,
      kemPublishedAt: null,
    })
    // Not the account's fault: still due
    expect(isDue((await row(did))?.nextAttemptAt)).toBe(true)
    // Still backing off: the account isn't retried right away
    await wait(200)
    expect(updateData).toHaveBeenCalledTimes(1)
  })

  it('holds priority accounts while backing off', async ({
    publishing: {
      ctx,
      progress,
      publisher,
      isPublished,
      createPreSpacesAccount,
    },
  }) => {
    const first = await createPreSpacesAccount()
    const second = await createPreSpacesAccount()
    using updateData = vi
      .spyOn(ctx.plcClient, 'updateData')
      .mockRejectedValueOnce(
        new plc.PlcClientError(429, undefined, 'Too Many Requests'),
      )

    // Only priority accounts are due before the jitter delay ends
    await using pub = publisher({
      jitterWindowMs: HOUR,
      plcBackoffBaseMs: 1_000,
    })
    await waitFor(async () => pub.state === 'waiting')
    await progress.bump(first)
    pub.wake()
    await waitFor(async () => pub.state === 'backoff')
    const backoffAt = Date.now()

    await progress.bump(second)
    pub.wake()
    await wait(300)
    expect(updateData).toHaveBeenCalledTimes(1)
    expect(await isPublished(second)).toBe(false)

    // Both go once the backoff ends
    await waitFor(() => isPublished(first))
    await waitFor(() => isPublished(second))
    expect(Date.now() - backoffAt).toBeGreaterThanOrEqual(700)
    expect(updateData).toHaveBeenCalledTimes(3)
  })

  it('backs off a single account on other errors', async ({
    publishing: { ctx, publisher, row, createPreSpacesAccount },
  }) => {
    const did = await createPreSpacesAccount()
    using _updateData = vi
      .spyOn(ctx.plcClient, 'updateData')
      .mockRejectedValue(new plc.PlcClientError(400, undefined, 'Bad op'))

    await using pub = publisher()
    await waitFor(async () => (await row(did))?.attempts === 1)

    const failed = await row(did)
    expect(failed?.lastError).toContain('Bad op')
    expect(Date.parse(failed?.nextAttemptAt ?? '')).toBeGreaterThan(
      Date.now() + 30_000,
    )
    expect(failed?.leaseOwner).toBeNull()
    expect(pub.state).not.toBe('backoff')
  })

  it('publishes each account once with two publishers', async ({
    publishing: { ctx, publisher, isPublished, createPreSpacesAccount, kemOps },
  }) => {
    const dids = await Promise.all([
      createPreSpacesAccount(),
      createPreSpacesAccount(),
      createPreSpacesAccount(),
      createPreSpacesAccount(),
    ])
    using sequenceIdentity = vi.spyOn(ctx.sequencer, 'sequenceIdentity')

    {
      await using _a = publisher({ owner: randomUUID() })
      await using _b = publisher({ owner: randomUUID() })
      for (const did of dids) await waitFor(() => isPublished(did))
    }

    for (const did of dids) {
      // genesis, then one publish after the kem key was stripped
      expect(await kemOps(did)).toHaveLength(2)
      expect(
        sequenceIdentity.mock.calls.filter(([called]) => called === did),
      ).toHaveLength(1)
    }
  })

  it('publishes priority accounts before the jitter delay ends', async ({
    publishing: {
      progress,
      publisher,
      isPublished,
      publishedKem,
      createPreSpacesAccount,
    },
  }) => {
    const waiting = await createPreSpacesAccount()
    const bumped = await createPreSpacesAccount()
    await progress.publishStartAt(HOUR, Date.now() + HOUR)

    using claimDue = vi.spyOn(progress, 'claimDue')
    await using pub = publisher({
      jitterWindowMs: HOUR,
      publishIntervalMs: HOUR,
      pollIntervalMs: HOUR,
    })
    // It starts out waiting: let it look for work, find none, and sleep
    await waitFor(async () => claimDue.mock.calls.length > 0)
    await claimDue.mock.results[0].value
    await wait(50)
    expect(pub.state).toBe('waiting')

    // The bump wakes the publisher: no wait for its next poll
    await progress.bump(bumped)
    await waitFor(() => isPublished(bumped))
    await waitFor(async () => pub.state === 'waiting')

    expect(await isPublished(waiting)).toBe(false)
    expect(await publishedKem(waiting)).toBeUndefined()
  })

  it('publishes promptly when an OAuth token grants space access', async ({
    publishing: {
      ctx,
      isPublished,
      publishedKem,
      kemDid,
      createPreSpacesAccount,
    },
  }) => {
    const waiting = await createPreSpacesAccount()
    const did = await createPreSpacesAccount()
    // @NOTE use the same progress instance as the PDS OAuth hook, including
    // its in-process wake listeners.
    const progress = ctx.spacesMigration.progress
    await progress.publishStartAt(HOUR, Date.now() + HOUR)
    using claimDue = vi.spyOn(progress, 'claimDue')
    await using pub = new SpacesMigrationPublisher(ctx, progress, {
      state: 'enabled',
      jitterWindowMs: HOUR,
      publishIntervalMs: HOUR,
      pollIntervalMs: HOUR,
    })
    pub.start()
    await waitFor(async () => claimDue.mock.calls.length > 0)
    await claimDue.mock.results[0].value
    await wait(50)
    expect(pub.state).toBe('waiting')

    const provider = ctx.oauthProvider!
    const found = await provider.accountManager.getAccount(did)
    if (!found) throw new Error('Account not found')
    const scope = 'atproto space:com.example.space'
    // @NOTE isolate permission-set resolution; token creation, the configured
    // hook, publisher wake-up, and PLC publication all use their real paths.
    using buildTokenScope = vi
      .spyOn(provider.lexiconManager, 'buildTokenScope')
      .mockResolvedValue(scope)
    type TokenArgs = Parameters<typeof provider.tokenManager.createToken>
    const clientId = 'https://client.example/client-metadata.json'
    const response = await provider.tokenManager.createToken(
      {
        id: clientId,
        metadata: { grant_types: ['authorization_code'] },
        sessionLifetime: HOUR,
      } as unknown as TokenArgs[0],
      { method: 'none' },
      {} as TokenArgs[2],
      found.account,
      null,
      {
        client_id: clientId,
        scope: 'atproto include:com.example.perms',
      } as TokenArgs[5],
      'cod-space-migration' as TokenArgs[6],
    )
    expect(response.scope).toBe(scope)
    expect(buildTokenScope).toHaveBeenCalledWith(
      'atproto include:com.example.perms',
      did,
    )

    await waitFor(() => isPublished(did))
    expect(await publishedKem(did)).toBe(await kemDid(did))
    expect(await publishedKem(waiting)).toBeUndefined()
  })

  it('records an account failure and moves on', async ({
    publishing: {
      ctx,
      progress,
      publisher,
      row,
      isPublished,
      createPreSpacesAccount,
    },
  }) => {
    const failing = await createPreSpacesAccount()
    using _getLastOp = vi
      .spyOn(ctx.plcClient, 'getLastOp')
      .mockRejectedValueOnce(new Error('boom'))
    await progress.bump(failing) // claimed first

    await using pub = publisher()
    await waitFor(async () => (await row(failing))?.attempts === 1)
    expect((await row(failing))?.lastError).toContain('boom')

    const next = await createPreSpacesAccount()
    pub.wake()
    await waitFor(() => isPublished(next))
  })

  it('refuses to start once destroyed', async ({
    publishing: { publisher },
  }) => {
    const pub = publisher({ pollIntervalMs: 60_000 })
    await pub.destroy()
    expect(() => pub.start()).toThrow('Destroyed')
  })

  it('never throws out of the loop', async ({
    publishing: { progress, publisher, isPublished, createPreSpacesAccount },
  }) => {
    const did = await createPreSpacesAccount()
    using claimDue = vi
      .spyOn(progress, 'claimDue')
      .mockRejectedValueOnce(new Error('db boom'))

    await using _pub = publisher({ pollIntervalMs: 20 })
    await waitFor(() => isPublished(did))
    expect(claimDue.mock.calls.length).toBeGreaterThan(1)
  })

  it('backs off the whole publisher when plc does not answer', async ({
    publishing: { ctx, publisher, row, createPreSpacesAccount },
  }) => {
    const did = await createPreSpacesAccount()
    using getLastOp = vi
      .spyOn(ctx.plcClient, 'getLastOp')
      .mockImplementation(() => new Promise(() => {}))

    await using pub = publisher({ plcTimeoutMs: 50 })
    await waitFor(async () => pub.state === 'backoff')

    expect(getLastOp).toHaveBeenCalledTimes(1)
    expect(getLastOp.mock.calls[0][1]?.signal?.aborted).toBe(true)
    expect(await row(did)).toMatchObject({
      attempts: 0,
      lastError: null,
      leaseOwner: null,
      kemPublishedAt: null,
    })
  })

  it('cancels a timed-out PLC update before submitting an operation', async ({
    plcServer,
    publishing: { ctx, publishedKem, createPreSpacesAccount },
  }) => {
    const did = await createPreSpacesAccount()
    let reads = 0
    let updateSignal: AbortSignal | null | undefined
    const fetchPlc = vi.fn<typeof fetch>(async (url, init) => {
      if (init?.method === 'GET' && ++reads === 2) {
        updateSignal = init.signal
        return new Promise<Response>((_, reject) => {
          updateSignal?.addEventListener(
            'abort',
            () => reject(updateSignal?.reason),
            { once: true },
          )
        })
      }
      return fetch(url, init)
    })
    const plcClient = new plc.Client(plcServer.url, { fetch: fetchPlc })

    await expect(
      publishAccount({ ...ctx, plcClient }, did, async () => true, {
        plcTimeoutMs: 100,
      }),
    ).rejects.toBeInstanceOf(PlcTimeoutError)

    expect(reads).toBe(2)
    expect(updateSignal?.aborted).toBe(true)
    expect(
      fetchPlc.mock.calls.some(([, init]) => init?.method === 'POST'),
    ).toBe(false)
    expect(await publishedKem(did)).toBeUndefined()
  })

  it('leaves no shutdown timer behind after stopping', async ({
    publishing: { publisher },
  }) => {
    // A distinctive delay picks out destroy()'s own timer
    const destroyTimeoutMs = 12_345
    const pub = publisher({ destroyTimeoutMs })
    await waitFor(async () => pub.state === 'idle')

    using setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
    using clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
    await pub.destroy()

    const shutdownTimers = setTimeoutSpy.mock.results
      .filter((_, i) => setTimeoutSpy.mock.calls[i][1] === destroyTimeoutMs)
      .map((result) => result.value)
    expect(shutdownTimers).toHaveLength(1)
    const cleared = clearTimeoutSpy.mock.calls.map(([timer]) => timer)
    expect(cleared).toContain(shutdownTimers[0])
  })

  it('bounds shutdown within a 10s stop grace by default', async ({
    publishing: { publisher },
  }) => {
    const pub = publisher()
    await waitFor(async () => pub.state === 'idle')
    using setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
    await pub.destroy()
    // Runs after or before the other worker's, so both fit Docker's default
    // grace with room for the rest of shutdown
    expect(setTimeoutSpy.mock.calls.map(([, ms]) => ms)).toContain(3_000)
  })

  it('stops promptly even with a step stuck', async ({
    publishing: { ctx, publisher, publishedKem, createPreSpacesAccount },
  }) => {
    const did = await createPreSpacesAccount()
    using _sequenceIdentity = vi
      .spyOn(ctx.sequencer, 'sequenceIdentity')
      .mockImplementation(() => new Promise(() => {}))
    const pub = publisher({ destroyTimeoutMs: 50 })
    await waitFor(async () => (await publishedKem(did)) !== undefined)
    await wait(50) // into sequenceIdentity

    const started = Date.now()
    await pub.destroy()
    expect(Date.now() - started).toBeLessThan(2_000)
  })

  it('records the doc moving elsewhere just before the plc update', async ({
    publishing: {
      ctx,
      publisher,
      row,
      publishedKem,
      updatePlc,
      createPreSpacesAccount,
      kemOps,
    },
  }) => {
    const did = await createPreSpacesAccount()
    const otherKey = await Secp256k1Keypair.create()
    const getLastOp = ctx.plcClient.getLastOp.bind(ctx.plcClient)
    using _getLastOp = vi
      .spyOn(ctx.plcClient, 'getLastOp')
      .mockImplementationOnce(async (did) => {
        const op = await getLastOp(did)
        // The user moves to another PDS, with its own signing key, keeping
        // our rotation key
        await updatePlc(did, (op) => ({
          ...op,
          verificationMethods: {
            ...op.verificationMethods,
            atproto: otherKey.did(),
          },
          services: {
            ...op.services,
            atproto_pds: {
              type: 'AtprotoPersonalDataServer',
              endpoint: 'https://elsewhere.test',
            },
          },
        }))
        return op
      })

    await using _pub = publisher()
    await waitFor(async () => (await row(did))?.unpublishableReason != null)

    expect((await row(did))?.unpublishableReason).toBe('signing-key-not-held')
    expect(await kemOps(did)).toHaveLength(1) // genesis only
    expect(await publishedKem(did)).toBeUndefined()
  })

  it('does not publish after losing the lease', async ({
    publishing: { ctx, db, publisher, row, createPreSpacesAccount, kemOps },
  }) => {
    const did = await createPreSpacesAccount()
    const getLastOp = ctx.plcClient.getLastOp.bind(ctx.plcClient)
    using _getLastOp = vi
      .spyOn(ctx.plcClient, 'getLastOp')
      .mockImplementationOnce(async (did) => {
        const op = await getLastOp(did)
        // Another process takes the row, e.g. after this one stalled
        await db.db
          .updateTable('spaces_migration')
          .set({
            leaseOwner: 'other',
            leaseExpiresAt: toDatetimeString(Date.now() + HOUR),
          })
          .where('did', '=', did as DidString)
          .execute()
        return op
      })
    using updateData = vi.spyOn(ctx.plcClient, 'updateData')

    await using pub = publisher()
    await waitFor(async () => pub.state === 'idle')

    expect(updateData).not.toHaveBeenCalled()
    expect(await kemOps(did)).toHaveLength(1) // genesis only
    expect(await row(did)).toMatchObject({
      leaseOwner: 'other',
      attempts: 0,
      kemPublishedAt: null,
    })
  })

  it('leaves deactivated accounts until they are activated', async ({
    publishing: {
      ctx,
      publisher,
      row,
      isPublished,
      publishedKem,
      kemDid,
      updatePlc,
      createPreSpacesAccount,
    },
  }) => {
    // As an inbound migration: deactivated here, its DID doc still pointing
    // at the old PDS with the old PDS's rotation key
    const did = await createPreSpacesAccount()
    await ctx.accountManager.deactivateAccount(did)
    const oldPdsKey = await Secp256k1Keypair.create()
    await updatePlc(did, (op) => ({
      ...op,
      rotationKeys: [oldPdsKey.did()],
      services: {
        ...op.services,
        atproto_pds: {
          type: 'AtprotoPersonalDataServer',
          endpoint: 'https://old-pds.test',
        },
      },
    }))

    {
      await using pub = publisher()
      await waitFor(async () => pub.state === 'idle')
    }
    expect(await row(did)).toMatchObject({
      unpublishableReason: null,
      attempts: 0,
      kemPublishedAt: null,
      leaseOwner: null,
    })

    // The migration's PLC op points the DID here, then the account activates
    await ctx.plcClient.updateData(did, oldPdsKey, (op) => ({
      ...op,
      rotationKeys: [ctx.plcRotationKey.did()],
      services: {
        ...op.services,
        atproto_pds: {
          type: 'AtprotoPersonalDataServer',
          endpoint: ctx.cfg.service.publicUrl,
        },
      },
    }))
    await ctx.accountManager.activateAccount(did)

    await using _pub = publisher()
    await waitFor(() => isPublished(did))
    expect(await publishedKem(did)).toBe(await kemDid(did))
  })

  it('parks deactivated accounts until they are activated', async ({
    publishing: { ctx, publisher, row, createPreSpacesAccount },
  }) => {
    const did = await createPreSpacesAccount()
    await ctx.accountManager.deactivateAccount(did)
    using updateData = vi.spyOn(ctx.plcClient, 'updateData')

    await using pub = publisher()
    await waitFor(async () => pub.state === 'idle')

    expect(updateData).not.toHaveBeenCalled()
    expect(await row(did)).toMatchObject({
      attempts: 0,
      kemPublishedAt: null,
      leaseOwner: null,
      nextAttemptAt: null,
    })

    await ctx.accountManager.activateAccount(did)
    expect(isDue((await row(did))?.nextAttemptAt)).toBe(true)
  })

  it('does not pace parking', async ({
    publishing: { ctx, publisher, row, createPreSpacesAccount },
  }) => {
    const dids = [
      await createPreSpacesAccount(),
      await createPreSpacesAccount(),
    ]
    for (const did of dids) await ctx.accountManager.deactivateAccount(did)

    // Paced, the second would wait an hour behind the first
    await using pub = publisher({ publishIntervalMs: HOUR })
    await waitFor(async () => {
      const rows = await Promise.all(dids.map(row))
      return rows.every((r) => r?.nextAttemptAt === null)
    })
    expect(pub.state).not.toBe('backoff')
  })

  it('leaves seeding to the sweep', async ({
    publishing: { progress, publisher },
  }) => {
    // Both start at boot; one seed scan of the actor table is enough
    using seed = vi.spyOn(progress, 'seed')
    await using pub = publisher()
    await waitFor(async () => pub.state === 'idle')
    expect(seed).not.toHaveBeenCalled()
  })

  it('stays out of the way when disabled', async ({
    publishing: { publisher, isPublished, createPreSpacesAccount },
  }) => {
    const did = await createPreSpacesAccount()
    await using pub = publisher({ state: 'disabled' })
    await wait(100)
    expect(pub.state).toBe('disabled')
    expect(await isPublished(did)).toBe(false)
  })

  it('summarizes progress', async ({
    publishing: { db, progress, createPreSpacesAccount },
  }) => {
    await createPreSpacesAccount()
    const summary = await progress.summary()
    const actors = await db.db
      .selectFrom('actor')
      .select((eb) => eb.fn.countAll<number>().as('count'))
      .executeTakeFirstOrThrow()
    expect(summary.total).toBe(Number(actors.count))
    expect(summary.keysPublished).toBeLessThan(summary.total)
    expect(summary).toEqual({
      total: expect.any(Number),
      storesMigrated: expect.any(Number),
      keysPublished: expect.any(Number),
      unpublishable: expect.any(Number),
      deactivated: expect.any(Number),
      failing: expect.any(Number),
      sweepFailing: expect.any(Number),
    })
  })

  it('counts parked deactivated accounts apart from failing ones', async ({
    publishing: {
      ctx,
      db,
      progress,
      publisher,
      row,
      tracked,
      createPreSpacesAccount,
    },
  }) => {
    // Deactivated after a failed attempt: parked once claimed, until activated
    const did = await createPreSpacesAccount()
    await tracked([did], (txn) =>
      txn.db
        .updateTable('spaces_migration')
        .set({ attempts: 1, lastError: 'boom' })
        .where('did', '=', did)
        .execute(),
    )
    const before = await progress.summary()
    await ctx.accountManager.deactivateAccount(did)
    // Counted once parked, not when deactivated
    expect(await progress.summary()).toEqual(before)

    {
      await using _pub = publisher()
      await waitFor(async () => (await row(did))?.nextAttemptAt === null)
    }
    const after = await progress.summary()
    expect(after.deactivated).toBe(before.deactivated + 1)
    expect(after.failing).toBe(before.failing - 1)
    expect(after.total).toBe(before.total)

    // A host is done once every account is published, unpublishable or
    // deactivated
    const pending = await db.db
      .selectFrom('spaces_migration')
      .select('did')
      .where('kemPublishedAt', 'is', null)
      .where('unpublishableReason', 'is', null)
      .where('did', '!=', did)
      .execute()
    await tracked(
      pending.map((r) => r.did),
      (txn) =>
        txn.db
          .updateTable('spaces_migration')
          .set({ kemPublishedAt: currentDatetimeString() })
          .where('kemPublishedAt', 'is', null)
          .where('unpublishableReason', 'is', null)
          .where('did', '!=', did)
          .execute(),
    )
    const done = await progress.summary()
    expect(done.total).toBe(
      done.keysPublished + done.unpublishable + done.deactivated,
    )
  })
})
