import { rm, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Selectable } from 'kysely'
import { describe, expect, vi } from 'vitest'
import { fileExists } from '@atproto/common'
import { P256Keypair, Secp256k1Keypair } from '@atproto/crypto'
import type { TestNetworkNoAppView } from '@atproto/dev-env'
import { BlobNotFoundError } from '@atproto/repo'
import { InvalidRequestError } from '@atproto/xrpc-server'
import type {
  Account,
  Actor,
  AppPassword,
  EmailToken,
  RefreshToken,
  RepoRoot,
  SpacesMigration,
} from '../src/account-manager/db/index.js'
import type { AppContext } from '../src/index.js'
import type { RepoSeq } from '../src/sequencer/db/index.js'
import type { SpacesMigrationSummary } from '../src/spaces-migration/progress.js'
import { noAppViewTestWithSeed } from './_fixtures.js'
import basicSeed from './seeds/basic.js'

const it = noAppViewTestWithSeed(basicSeed)
  // What the database held once seeded, before the first test.
  .extend('initialDbContents', { scope: 'file', auto: true }, ({ sc }) =>
    getDbContents(sc.network.pds.ctx),
  )
  .extend(
    'sendMailMock',
    { scope: 'file', auto: true },
    ({ network }, { onCleanup }) => {
      const sendMailMock = vi
        .spyOn(network.pds.ctx.mailer.transporter, 'sendMail')
        .mockImplementation(async () => {})
      onCleanup(() => sendMailMock.mockRestore())
      return sendMailMock
    },
  )
  .extend('deletion', { scope: 'file' }, () => ({}) as { token: string })

describe('account deletion', () => {
  it.beforeEach(({ sendMailMock }) => {
    // Catch-all: never actually send, but keep recording calls for assertions.
    sendMailMock.mockClear()
  })

  it('requests account deletion', async ({
    network,
    sc,
    sendMailMock,
    deletion,
  }) => {
    const ctx = network.pds.ctx
    const agent = network.pds.getAgent()
    // chose carol because she has blobs
    const carol = sc.accounts[sc.dids.carol]
    using sendAccountDeleteMock = vi.spyOn(ctx.mailer, 'sendAccountDelete')

    await agent.api.com.atproto.server.requestAccountDelete(undefined, {
      headers: sc.getHeaders(carol.did),
    })

    expect(sendAccountDeleteMock).toHaveBeenCalledTimes(1)
    expect(sendMailMock).toHaveBeenCalledTimes(1)

    const [params] = sendAccountDeleteMock.mock.lastCall!
    expect(params).toEqual({
      token: expect.any(String),
    })

    const [mail] = sendMailMock.mock.lastCall!
    expect(mail.to).toEqual(carol.email)
    expect(mail.subject).toBe(
      `Your Development PDS account deletion code is ${params.token}`,
    )
    expect(mail.html).toContain('To permanently delete your account')

    deletion.token = params.token
  })

  it('fails account deletion with a bad token', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const carol = sc.accounts[sc.dids.carol]
    const attempt = agent.api.com.atproto.server.deleteAccount({
      token: '123456',
      did: carol.did,
      password: carol.password,
    })
    await expect(attempt).rejects.toThrow('Token is invalid')
  })

  it('fails account deletion with a bad password', async ({
    network,
    sc,
    deletion,
  }) => {
    const agent = network.pds.getAgent()
    const carol = sc.accounts[sc.dids.carol]
    const { token } = deletion
    expect(token).toBeDefined()
    const attempt = agent.api.com.atproto.server.deleteAccount({
      token,
      did: carol.did,
      password: 'bad-pass',
    })
    await expect(attempt).rejects.toThrow('Invalid did or password')
  })

  it('blocks confirmation while the account is taken down', async ({
    network,
    sc,
    deletion,
  }) => {
    const agent = network.pds.getAgent()
    const carol = sc.accounts[sc.dids.carol]
    const { token } = deletion
    expect(token).toBeDefined()
    const setTakedown = (applied: boolean) =>
      agent.api.com.atproto.admin.updateSubjectStatus(
        {
          subject: {
            $type: 'com.atproto.admin.defs#repoRef',
            did: carol.did,
          },
          takedown: { applied },
        },
        {
          encoding: 'application/json',
          headers: network.pds.adminAuthHeaders(),
        },
      )
    await setTakedown(true)
    try {
      await expect(
        agent.api.com.atproto.server.deleteAccount({
          token,
          did: carol.did,
          password: carol.password,
        }),
      ).rejects.toMatchObject({ error: 'AccountTakedown' })
    } finally {
      await setTakedown(false)
    }
  })

  it('deletes account with a valid token & password', async ({
    network,
    sc,
    deletion,
  }) => {
    const agent = network.pds.getAgent()
    const carol = sc.accounts[sc.dids.carol]
    const { token } = deletion
    expect(token).toBeDefined()
    await agent.api.com.atproto.server.deleteAccount({
      token,
      did: carol.did,
      password: carol.password,
    })
    await network.processAll() // Finish background hard-deletions
  })

  it('no longer lets the user log in', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const carol = sc.accounts[sc.dids.carol]
    const attempt = agent.api.com.atproto.server.createSession({
      identifier: carol.handle,
      password: carol.password,
    })
    await expect(attempt).rejects.toThrow('Invalid identifier or password')
  })

  it('no longer store the user account or repo', async ({
    network,
    sc,
    initialDbContents,
  }) => {
    const ctx = network.pds.ctx
    const carol = sc.accounts[sc.dids.carol]
    const updatedDbContents = await getDbContents(ctx)
    expect(updatedDbContents.repoRoots).toEqual(
      initialDbContents.repoRoots.filter((row) => row.did !== carol.did),
    )
    expect(updatedDbContents.userAccounts).toEqual(
      initialDbContents.userAccounts.filter((row) => row.did !== carol.did),
    )
    // check we didn't touch other user seqs
    expect(
      updatedDbContents.repoSeqs.filter((row) => row.did !== carol.did),
    ).toEqual(initialDbContents.repoSeqs.filter((row) => row.did !== carol.did))
    // check all seqs for this did are gone, except for the tombstone & account events
    expect(
      updatedDbContents.repoSeqs
        .filter((row) => row.did === carol.did)
        .every((row) => row.eventType === 'account'),
    ).toBe(true)
    // check we do have a account (deletion) event for this did
    expect(
      updatedDbContents.repoSeqs.filter(
        (row) => row.did === carol.did && row.eventType === 'account',
      ).length,
    ).toEqual(1)
    expect(updatedDbContents.appPasswords).toEqual(
      initialDbContents.appPasswords.filter((row) => row.did !== carol.did),
    )
    expect(updatedDbContents.emailTokens).toEqual(
      initialDbContents.emailTokens.filter((row) => row.did !== carol.did),
    )
    expect(updatedDbContents.refreshTokens).toEqual(
      initialDbContents.refreshTokens.filter((row) => row.did !== carol.did),
    )
    // Born settled, her migration state goes with her actor
    expect(initialDbContents.kemKeyStates).toContainEqual({
      did: carol.did,
      kemKeyState: 'published',
    })
    expect(updatedDbContents.kemKeyStates).toEqual(
      initialDbContents.kemKeyStates.filter((row) => row.did !== carol.did),
    )
    expect(updatedDbContents.spacesMigrations).toEqual(
      initialDbContents.spacesMigrations.filter((row) => row.did !== carol.did),
    )
    expect(updatedDbContents.spacesMigrationStats).toEqual({
      ...initialDbContents.spacesMigrationStats,
      total: initialDbContents.spacesMigrationStats.total - 1,
      storesMigrated: initialDbContents.spacesMigrationStats.storesMigrated - 1,
      keysPublished: initialDbContents.spacesMigrationStats.keysPublished - 1,
    })
  })

  it('deletes the users actor store', async ({ network, sc }) => {
    const carol = sc.accounts[sc.dids.carol]
    const carolLoc = await network.pds.ctx.actorStore.getLocation(carol.did)
    const dbExists = await fileExists(carolLoc.dbLocation)
    expect(dbExists).toBe(false)
    const walExists = await fileExists(`${carolLoc.dbLocation}-wal`)
    expect(walExists).toBe(false)
    const shmExists = await fileExists(`${carolLoc.dbLocation}-shm`)
    expect(shmExists).toBe(false)
    const { actorStore } = network.pds.ctx
    expect(await fileExists(path.join(actorStore.deletedDir, carol.did))).toBe(
      false,
    )
  })

  it('deletes relevant blobs', async ({ network, sc }) => {
    const carol = sc.accounts[sc.dids.carol]
    const imgs = sc.posts[carol.did][0].images
    const first = imgs[0].image.ref
    const second = imgs[1].image.ref
    const blobstore = network.pds.ctx.blobstore(carol.did)
    const attempt1 = blobstore.getBytes(first)
    await expect(attempt1).rejects.toThrow(BlobNotFoundError)
    const attempt2 = blobstore.getBytes(second)
    await expect(attempt2).rejects.toThrow(BlobNotFoundError)
  })

  it('maintains blobs from other actors', async ({ network, sc }) => {
    const bobBlobstore = network.pds.ctx.blobstore(sc.dids.bob)
    const [img] = sc.replies[sc.dids.bob][0].images
    const attempt = bobBlobstore.getBytes(img.image.ref)
    await expect(attempt).resolves.toBeDefined()
  })

  it('can delete an empty user', async ({ network, sc }) => {
    const ctx = network.pds.ctx
    const agent = network.pds.getAgent()
    using sendAccountDeleteMock = vi.spyOn(ctx.mailer, 'sendAccountDelete')

    const eve = await sc.createAccount('eve', {
      handle: 'eve.test',
      email: 'eve@test.com',
      password: 'eve-test',
    })

    await agent.api.com.atproto.server.requestAccountDelete(undefined, {
      headers: sc.getHeaders(eve.did),
    })

    expect(sendAccountDeleteMock).toHaveBeenCalledTimes(1)
    const [params] = sendAccountDeleteMock.mock.lastCall!

    await agent.api.com.atproto.server.deleteAccount({
      token: params.token,
      did: eve.did,
      password: eve.password,
    })
  })

  it('lets an administrator delete a taken-down account', async ({
    network,
    sc,
  }) => {
    const agent = network.pds.getAgent()
    const ferris = await sc.createAccount('ferris', {
      handle: 'ferris.test',
      email: 'ferris@test.com',
      password: 'ferris-test',
    })

    const tryUnauthed = agent.api.com.atproto.admin.deleteAccount({
      did: ferris.did,
    })
    await expect(tryUnauthed).rejects.toThrow('Authentication Required')

    const { data: acct } = await agent.api.com.atproto.admin.getAccountInfo(
      { did: ferris.did },
      { headers: network.pds.adminAuthHeaders() },
    )
    expect(acct.did).toBe(ferris.did)

    await agent.api.com.atproto.admin.updateSubjectStatus(
      {
        subject: { $type: 'com.atproto.admin.defs#repoRef', did: ferris.did },
        takedown: { applied: true },
      },
      { headers: network.pds.adminAuthHeaders() },
    )

    await agent.api.com.atproto.admin.deleteAccount(
      { did: ferris.did },
      {
        headers: network.pds.adminAuthHeaders(),
        encoding: 'application/json',
      },
    )

    const tryGetAccountInfo = agent.api.com.atproto.admin.getAccountInfo(
      { did: ferris.did },
      { headers: network.pds.adminAuthHeaders() },
    )
    await expect(tryGetAccountInfo).rejects.toThrow('Account not found')
  })
})

describe('account deletion in two phases', () => {
  const adminDelete = (network: TestNetworkNoAppView, did: string) =>
    network.pds.getAgent().api.com.atproto.admin.deleteAccount(
      { did },
      {
        headers: network.pds.adminAuthHeaders(),
        encoding: 'application/json',
      },
    )

  it('blocks the account before its data is removed', async ({
    network,
    sc,
  }) => {
    const ctx = network.pds.ctx
    const agent = network.pds.getAgent()
    const gina = await sc.createAccount('gina', {
      handle: 'gina.test',
      email: 'gina@test.com',
      password: 'gina-test',
    })
    await adminDelete(network, gina.did)

    await expect(
      agent.api.com.atproto.sync.getRepoStatus({ did: gina.did }),
    ).rejects.toMatchObject({ error: 'RepoNotFound' })
    await expect(ctx.actorStore.read(gina.did, async () => {})).rejects.toThrow(
      'Repo not found',
    )
    expect(await ctx.actorStore.isDeleting(gina.did)).toBe(true)
    // Asked again, as an entryway retries
    await adminDelete(network, gina.did)
    await expect(
      ctx.actorStore.create(
        gina.did,
        await Secp256k1Keypair.create({ exportable: true }),
        await P256Keypair.create({ exportable: true }),
      ),
    ).rejects.toThrow('This account is still being deleted')

    await network.processAll()

    expect(await ctx.actorStore.isDeleting(gina.did)).toBe(false)
    const { directory } = await ctx.actorStore.getLocation(gina.did)
    expect(await fileExists(directory)).toBe(false)
  })

  it('retries removing the data until it succeeds', async ({ network, sc }) => {
    const ctx = network.pds.ctx
    const hank = await sc.createAccount('hank', {
      handle: 'hank.test',
      email: 'hank@test.com',
      password: 'hank-test',
    })
    using removeHidden = vi
      .spyOn(ctx.actorStore, 'removeHidden')
      .mockRejectedValueOnce(new Error('disk on fire'))

    await adminDelete(network, hank.did)
    await network.processAll()
    expect(await ctx.actorStore.isDeleting(hank.did)).toBe(true)
    await network.processAll()

    expect(removeHidden).toHaveBeenCalledTimes(2)
    expect(await ctx.actorStore.isDeleting(hank.did)).toBe(false)
    const { directory } = await ctx.actorStore.getLocation(hank.did)
    expect(await fileExists(directory)).toBe(false)
  })

  it('finishes a deletion that failed before deleting the rows when retried', async ({
    network,
    sc,
  }) => {
    const ctx = network.pds.ctx
    const kim = await sc.createAccount('kim', {
      handle: 'kim.test',
      email: 'kim@test.com',
      password: 'kim-test',
    })
    using _deleteRows = vi
      .spyOn(ctx.accountManager, 'deleteAccount')
      .mockRejectedValueOnce(new Error('db on fire'))

    await expect(adminDelete(network, kim.did)).rejects.toThrow()
    await network.processAll()

    // Still an account, so its data is left alone
    expect(await ctx.accountManager.getAccountAdminStatus(kim.did)).toBeTruthy()
    expect(await ctx.actorStore.isDeleting(kim.did)).toBe(true)

    await adminDelete(network, kim.did)
    await network.processAll()

    expect(await ctx.accountManager.getAccountAdminStatus(kim.did)).toBeNull()
    expect(await ctx.actorStore.isDeleting(kim.did)).toBe(false)
  })

  it('deletes an account whose store has no schema', async ({
    network,
    sc,
  }) => {
    const ctx = network.pds.ctx
    const ivy = await sc.createAccount('ivy', {
      handle: 'ivy.test',
      email: 'ivy@test.com',
      password: 'ivy-test',
    })
    const { directory, dbLocation } = await ctx.actorStore.getLocation(ivy.did)
    await rm(`${dbLocation}-wal`, { force: true })
    await rm(`${dbLocation}-shm`, { force: true })
    await writeFile(dbLocation, '')
    await expect(ctx.actorStore.read(ivy.did, async () => {})).rejects.toThrow(
      'no such table: kysely_migration',
    )

    await adminDelete(network, ivy.did)
    await network.processAll()

    expect(await ctx.actorStore.isDeleting(ivy.did)).toBe(false)
    expect(await fileExists(directory)).toBe(false)
  })

  it('keeps an account taken down during its deletion', async ({
    network,
    sc,
  }) => {
    const ctx = network.pds.ctx
    const mia = await sc.createAccount('mia', {
      handle: 'mia.test',
      email: 'mia@test.com',
      password: 'mia-test',
    })
    await network.pds.getAgent().api.com.atproto.admin.updateSubjectStatus(
      {
        subject: { $type: 'com.atproto.admin.defs#repoRef', did: mia.did },
        takedown: { applied: true },
      },
      { headers: network.pds.adminAuthHeaders() },
    )
    // As if the takedown landed after the deletion checked for one
    using _status = vi
      .spyOn(ctx.accountManager, 'getAccountAdminStatus')
      .mockResolvedValueOnce({
        takedown: { applied: false },
        deactivated: { applied: false },
      })

    await expect(
      ctx.accountDeleter.delete(mia.did, { checkTakedown: true }),
    ).rejects.toThrow('Account has been taken down')

    expect(
      await ctx.accountManager.getAccountAdminStatus(mia.did),
    ).toMatchObject({ takedown: { applied: true } })
  })

  it('leaves alone a DID whose account is being created', async ({
    network,
    sc,
  }) => {
    const ctx = network.pds.ctx
    const sendOperation = ctx.plcClient.sendOperation.bind(ctx.plcClient)
    // An administrator deletes the DID once its store exists, before its
    // account rows do
    using _send = vi
      .spyOn(ctx.plcClient, 'sendOperation')
      .mockImplementationOnce(async (did, op) => {
        await sendOperation(did, op)
        await adminDelete(network, did)
      })

    const nina = await sc.createAccount('nina', {
      handle: 'nina.test',
      email: 'nina@test.com',
      password: 'nina-test',
    })

    expect(
      await ctx.accountManager.getAccountAdminStatus(nina.did),
    ).not.toBeNull()
    expect(await ctx.actorStore.isDeleting(nina.did)).toBe(false)
  })

  it('deletes a store left without an account', async ({ network, sc }) => {
    const ctx = network.pds.ctx
    const ora = await sc.createAccount('ora', {
      handle: 'ora.test',
      email: 'ora@test.com',
      password: 'ora-test',
    })
    await network.processAll()
    // Its rows deleted, its store left, and unchanged since, unlike the store
    // of an account being created
    await ctx.accountManager.deleteAccount(ora.did)
    const { directory } = await ctx.actorStore.getLocation(ora.did)
    await utimes(directory, new Date(0), new Date(0))

    await adminDelete(network, ora.did)
    expect(await ctx.actorStore.isDeleting(ora.did)).toBe(true)
    await network.processAll()

    expect(await ctx.actorStore.isDeleting(ora.did)).toBe(false)
    expect(await fileExists(directory)).toBe(false)
  })

  it('keeps the error of a failed creation when removing its store fails', async ({
    network,
    sc,
  }) => {
    const ctx = network.pds.ctx
    using _create = vi
      .spyOn(ctx.accountManager, 'createAccountAndSession')
      .mockRejectedValueOnce(new InvalidRequestError('Handle race lost'))
    using destroy = vi
      .spyOn(ctx.actorStore, 'destroy')
      .mockRejectedValueOnce(new Error('blob store down'))

    await expect(
      sc.createAccount('lena', {
        handle: 'lena.test',
        email: 'lena@test.com',
        password: 'lena-test',
      }),
    ).rejects.toThrow('Handle race lost')

    expect(destroy).toHaveBeenCalledOnce()
  })

  it('succeeds without a tombstone when there is nothing to delete', async ({
    network,
  }) => {
    const did = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'

    await adminDelete(network, did)

    const events = await network.pds.ctx.sequencer.db.db
      .selectFrom('repo_seq')
      .select('seq')
      .where('did', '=', did)
      .execute()
    expect(events).toEqual([])
  })
})

type DbContents = {
  repoRoots: RepoRoot[]
  userAccounts: Selectable<Account>[]
  appPasswords: AppPassword[]
  emailTokens: EmailToken[]
  refreshTokens: RefreshToken[]
  repoSeqs: Selectable<RepoSeq>[]
  spacesMigrations: Selectable<SpacesMigration>[]
  kemKeyStates: Pick<Selectable<Actor>, 'did' | 'kemKeyState'>[]
  spacesMigrationStats: SpacesMigrationSummary
}

const getDbContents = async (ctx: AppContext): Promise<DbContents> => {
  const { sequencer, accountManager } = ctx
  const db = accountManager.db
  const [
    repoRoots,
    userAccounts,
    appPasswords,
    emailTokens,
    refreshTokens,
    repoSeqs,
    spacesMigrations,
    kemKeyStates,
    spacesMigrationStats,
  ] = await Promise.all([
    db.db.selectFrom('repo_root').orderBy('did').selectAll().execute(),
    db.db.selectFrom('account').orderBy('did').selectAll().execute(),
    db.db
      .selectFrom('app_password')
      .orderBy('did')
      .orderBy('name')
      .selectAll()
      .execute(),
    db.db.selectFrom('email_token').orderBy('token').selectAll().execute(),
    db.db.selectFrom('refresh_token').orderBy('id').selectAll().execute(),
    sequencer.db.db.selectFrom('repo_seq').orderBy('seq').selectAll().execute(),
    db.db.selectFrom('spaces_migration').orderBy('did').selectAll().execute(),
    db.db
      .selectFrom('actor')
      .select(['did', 'kemKeyState'])
      .orderBy('did')
      .execute(),
    ctx.spacesMigration.progress.summary(),
  ])

  return {
    repoRoots,
    userAccounts,
    appPasswords,
    emailTokens,
    refreshTokens,
    repoSeqs,
    spacesMigrations,
    kemKeyStates,
    spacesMigrationStats,
  }
}
