import fs, { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import SqliteDB from 'better-sqlite3'
import { assert, describe, expect, test, vi } from 'vitest'
import { MINUTE, fileExists } from '@atproto/common'
import { P256Keypair, Secp256k1Keypair } from '@atproto/crypto'
import type { DidString } from '@atproto/lex-schema'
import type { BlobStore } from '@atproto/repo'
import { InternalServerError } from '@atproto/xrpc-server'
import { BackgroundQueue } from '../background.js'
import { Migrator } from '../db/migrator.js'
import { events } from '../events.js'
import type { ActorStoreResources } from './actor-store-resources.js'
import { ActorStore } from './actor-store.js'

/** A file or test fixture: an actor store in a temp dir, removed on cleanup. */
const storeFixture =
  (prefix: string, blobstore: ActorStoreResources['blobstore']) =>
  async (
    { backgroundQueue }: { backgroundQueue: BackgroundQueue },
    { onCleanup }: { onCleanup: (cleanup: () => Promise<void>) => void },
  ) => {
    const directory = await mkdtemp(path.join(tmpdir(), prefix))
    onCleanup(() => rm(directory, { recursive: true, force: true }))
    return new ActorStore(
      {
        directory,
        cacheSize: 0,
        disableWalAutoCheckpoint: false,
        synchronousFull: false,
      },
      { backgroundQueue, blobstore },
    )
  }

const noBlobstore = () => {
  throw new Error('Unexpected blob store access')
}

const SPACE_TABLES = [
  'space',
  'memberspace_member',
  'space_policy',
  'space_record',
  'space_record_blob',
  'space_repo',
  'space_record_oplog',
  'space_writer',
  'space_notify_registration',
]

const it = test
  .extend('backgroundQueue', { scope: 'file' }, ({}, { onCleanup }) => {
    const backgroundQueue = new BackgroundQueue(undefined)
    onCleanup(() => backgroundQueue.destroy())
    return backgroundQueue
  })
  .extend('pathsStore', storeFixture('actor-store-paths-', noBlobstore))
  .extend(
    'kemStore',
    { scope: 'file' },
    storeFixture('kem-key-storage-', noBlobstore),
  )
  .extend(
    'migrationStore',
    { scope: 'file' },
    storeFixture(
      'actor-store-migrate-',
      // @NOTE Readers open (and dispose of) the account's blob store
      () => ({ async [Symbol.asyncDispose]() {} }) as unknown as BlobStore,
    ),
  )
  // The blob store of every account in destroyStore
  .extend('blobstore', () => ({
    deleteAll: vi.fn(async () => {}),
    async [Symbol.asyncDispose]() {},
  }))
  .extend('destroyStore', ({ backgroundQueue, blobstore }, context) =>
    storeFixture(
      'actor-store-destroy-',
      () => blobstore as unknown as BlobStore,
    )({ backgroundQueue }, context),
  )
  // Accounts in the migration store, and what their store files hold
  .extend('accounts', { scope: 'file' }, ({ migrationStore: store }) => {
    let counter = 0
    // As com.atproto.server.createAccount sets up its store
    const createAccount = async () => {
      const did = `did:example:user${counter++}` as DidString
      await store.create(
        did,
        await Secp256k1Keypair.create({ exportable: true }),
        await P256Keypair.create({ exportable: true }),
      )
      await store.transact(did, (txn) => txn.repo.createRepo([]))
      return did
    }

    const withFile = async <T>(
      did: string,
      fn: (db: SqliteDB.Database) => T,
    ) => {
      const { dbLocation } = await store.getLocation(did)
      await using stack = new AsyncDisposableStack()
      const db = stack.adopt(new SqliteDB(dbLocation), (db) => db.close())
      return fn(db)
    }

    // A store as created by the release before spaces: migration '001' only
    const createPreSpacesStore = async () => {
      const did = await createAccount()
      await withFile(did, (db) => {
        for (const table of SPACE_TABLES) db.exec(`drop table "${table}"`)
        db.prepare('delete from kysely_migration where name = ?').run('002')
      })
      return did
    }

    const tables = (did: string) =>
      withFile(did, (db) =>
        db
          .prepare("select name from sqlite_master where type = 'table'")
          .all()
          .map((row) => (row as { name: string }).name),
      )

    const migrations = (did: string) =>
      withFile(did, (db) =>
        db
          .prepare('select name from kysely_migration order by name')
          .all()
          .map((row) => (row as { name: string }).name),
      )

    return { createAccount, withFile, createPreSpacesStore, tables, migrations }
  })

describe('actor store paths', () => {
  it.for(['../escape', 'did:web:example.com/../../escape', '..\\escape', '.'])(
    'rejects unsafe account and reservation paths: %s',
    async (part, { pathsStore: store }) => {
      await expect(store.getLocation(part)).rejects.toThrow('unsafe path part')
      await expect(store.reserveSigningKeypair(part)).rejects.toThrow(
        'unsafe path part',
      )
      await expect(store.reserveKemKeypair(part)).rejects.toThrow(
        'unsafe path part',
      )
      await expect(store.getReservedSigningKeypair(part)).rejects.toThrow(
        'unsafe path part',
      )
      await expect(store.getReservedKemKeypair(part)).rejects.toThrow(
        'unsafe path part',
      )
    },
  )

  it.for(['did', 'signingKey', 'kemKey'] as const)(
    'validates %s before deleting any reservations',
    async (invalidField, { pathsStore: store }) => {
      const did = 'did:web:example.com'
      const signingKey = await store.reserveSigningKeypair(did)
      const kemKey = await store.reserveKemKeypair(did)
      const paths = [
        path.join(store.reservedSigningKeyDir, did),
        path.join(store.reservedKemKeyDir, did),
      ]
      const before = await Promise.all(paths.map((loc) => readFile(loc)))
      const input = { did, signingKey, kemKey, [invalidField]: '../escape' }

      await expect(store.clearReservedKeys(input.did, input)).rejects.toThrow(
        'unsafe path part',
      )

      expect(await Promise.all(paths.map((loc) => readFile(loc)))).toEqual(
        before,
      )
      expect((await store.getReservedSigningKeypair(did))?.did()).toBe(
        signingKey,
      )
      expect((await store.getReservedKemKeypair(did))?.did()).toBe(kemKey)

      await store.clearReservedKeys(did, { signingKey, kemKey })
      await expect(
        store.getReservedSigningKeypair(did),
      ).resolves.toBeUndefined()
      await expect(store.getReservedKemKeypair(did)).resolves.toBeUndefined()
    },
  )

  it('clears reservations filed under each key', async ({
    pathsStore: store,
  }) => {
    const signingKey = await store.reserveSigningKeypair()
    const kemKey = await store.reserveKemKeypair()
    expect((await store.getReservedSigningKeypair(signingKey))?.did()).toBe(
      signingKey,
    )
    expect((await store.getReservedKemKeypair(kemKey))?.did()).toBe(kemKey)

    await store.clearReservedKeys('did:web:example.com', { signingKey, kemKey })

    await expect(
      store.getReservedSigningKeypair(signingKey),
    ).resolves.toBeUndefined()
    await expect(store.getReservedKemKeypair(kemKey)).resolves.toBeUndefined()
  })
})

describe('kem key storage', () => {
  it('creates a kem key once under concurrent ensure', async ({
    kemStore: store,
  }) => {
    const did = 'did:example:concurrent'
    const { directory, kemKeyLocation } = await store.getLocation(did)
    await fs.mkdir(directory, { recursive: true })
    expect(await store.kemKeypair(did)).toBeUndefined()

    const keys = await Promise.all(
      Array.from({ length: 10 }, () => store.ensureKemKeypair(did)),
    )
    expect(new Set(keys.map((k) => k.did())).size).toBe(1)

    const onDisk = await P256Keypair.import(await fs.readFile(kemKeyLocation))
    expect(onDisk.did()).toBe(keys[0].did())
    expect((await store.kemKeypair(did))?.did()).toBe(keys[0].did())
    const leftovers = (await fs.readdir(directory)).filter((f) =>
      f.endsWith('.tmp'),
    )
    expect(leftovers).toEqual([])
  })

  it('does not create the directory of an account that is gone', async ({
    kemStore: store,
  }) => {
    const did = 'did:example:gone'
    const { directory } = await store.getLocation(did)
    await expect(store.ensureKemKeypair(did)).rejects.toThrow()
    await expect(fs.access(directory)).rejects.toThrow()
  })

  it('never overwrites an existing kem key', async ({ kemStore: store }) => {
    const did = 'did:example:created'
    const kem = await P256Keypair.create({ exportable: true })
    const signing = await Secp256k1Keypair.create({ exportable: true })
    await store.create(did, signing, kem)
    const ensured = await store.ensureKemKeypair(did)
    expect(ensured.did()).toBe(kem.did())
    expect((await store.kemKeypair(did))?.did()).toBe(kem.did())
  })

  it('replaces an orphaned kem key when create runs without a store', async ({
    kemStore: store,
  }) => {
    const did = 'did:example:orphan'
    const { directory, kemKeyLocation } = await store.getLocation(did)
    await fs.mkdir(directory, { recursive: true })
    const orphan = await P256Keypair.create({ exportable: true })
    await fs.writeFile(kemKeyLocation, await orphan.export())

    const kem = await P256Keypair.create({ exportable: true })
    const signing = await Secp256k1Keypair.create({ exportable: true })
    await store.create(did, signing, kem)
    const onDisk = await P256Keypair.import(await fs.readFile(kemKeyLocation))
    expect(onDisk.did()).toBe(kem.did())
    expect(onDisk.did()).not.toBe(orphan.did())
  })

  it('leaves the kem key untouched when the store already exists', async ({
    kemStore: store,
  }) => {
    const did = 'did:example:existing'
    const kem = await P256Keypair.create({ exportable: true })
    const signing = await Secp256k1Keypair.create({ exportable: true })
    await store.create(did, signing, kem)
    const { kemKeyLocation } = await store.getLocation(did)
    const before = await fs.readFile(kemKeyLocation)

    const otherKem = await P256Keypair.create({ exportable: true })
    await expect(store.create(did, signing, otherKem)).rejects.toThrow(
      'Repo already exists',
    )
    expect(Buffer.from(await fs.readFile(kemKeyLocation))).toEqual(
      Buffer.from(before),
    )
    expect((await store.kemKeypair(did))?.did()).toBe(kem.did())
  })

  it('reserves and reloads a kem key by did and by key', async ({
    kemStore: store,
  }) => {
    const did = 'did:example:reserved'
    const keyDid = await store.reserveKemKeypair(did)
    expect(keyDid).toMatch(/^did:key:/)
    // reserving again for the same did is stable
    expect(await store.reserveKemKeypair(did)).toBe(keyDid)
    expect((await store.getReservedKemKeypair(did))?.did()).toBe(keyDid)

    // without a did, the key is stored under its own did:key
    const anonKeyDid = await store.reserveKemKeypair()
    expect((await store.getReservedKemKeypair(anonKeyDid))?.did()).toBe(
      anonKeyDid,
    )
  })
})

describe('actor store migration on open', () => {
  it('migrates a pre-spaces store when it is opened', async ({
    migrationStore: store,
    accounts: { createPreSpacesStore, tables, migrations },
  }) => {
    const did = await createPreSpacesStore()
    expect(await tables(did)).not.toContain('space')

    await store.read(did, async (reader) => {
      await reader.repo.storage.getRoot()
    })

    expect(await tables(did)).toEqual(expect.arrayContaining(SPACE_TABLES))
    expect(await migrations(did)).toEqual(['001', '002'])
  })

  it('migrates once when two requests open a pre-spaces store together', async ({
    migrationStore: store,
    accounts: { createPreSpacesStore, tables, migrations },
  }) => {
    const did = await createPreSpacesStore()
    const read = () => store.read(did, async () => {})
    await Promise.all([read(), read()])
    expect(await migrations(did)).toEqual(['001', '002'])
    expect(await tables(did)).toContain('space')
  })

  it('does not run the migrator when the store is current', async ({
    migrationStore: store,
    accounts: { createAccount },
  }) => {
    const did = await createAccount()
    using spy = vi.spyOn(Migrator.prototype, 'migrateToLatestOrThrow')
    await store.read(did, async () => {})
    expect(spy).toHaveBeenCalledTimes(0)
  })

  it('opens a store a newer version migrated', async ({
    migrationStore: store,
    accounts: { createAccount, withFile, migrations },
  }) => {
    const did = await createAccount()
    await withFile(did, (db) =>
      db
        .prepare('insert into kysely_migration (name, timestamp) values (?, ?)')
        .run('999-future', new Date().toISOString()),
    )
    await store.read(did, async () => {})
    expect(await migrations(did)).toEqual(['001', '002', '999-future'])
  })
})

describe('opening an actor store', () => {
  it('never creates the store it opens', async ({
    migrationStore: store,
    accounts: { createAccount },
  }) => {
    const did = await createAccount()
    const { directory, dbLocation } = await store.getLocation(did)
    // Removed, but not its directory
    for (const suffix of ['', '-wal', '-shm']) {
      await rm(`${dbLocation}${suffix}`, { force: true })
    }

    await expect(store.read(did, async () => {})).rejects.toThrow(
      'Repo not found',
    )
    await expect(store.isMigrated(did)).rejects.toThrow('Repo not found')

    expect(await fileExists(dbLocation)).toBe(false)
    expect(await fileExists(directory)).toBe(true)
  })

  it('reports a store that has no schema, and leaves it as it is', async ({
    migrationStore: store,
    accounts: { createAccount, tables },
  }) => {
    const did = await createAccount()
    const { dbLocation } = await store.getLocation(did)
    await rm(`${dbLocation}-wal`, { force: true })
    await rm(`${dbLocation}-shm`, { force: true })
    await fs.writeFile(dbLocation, '')
    using unreadable = vi.spyOn(events, 'actorStoreUnreadable')

    await expect(store.read(did, async () => {})).rejects.toSatisfy((err) => {
      assert(err instanceof InternalServerError)
      expect(err.message).toBe('Actor store is unreadable')
      expect(err.cause).toHaveProperty(
        'message',
        'no such table: kysely_migration',
      )
      return true
    })

    expect(unreadable).toHaveBeenCalledExactlyOnceWith(did)
    expect(await tables(did)).toEqual([])
  })
})

// As com.atproto.server.createAccount sets up its store
const createAccountIn = async (store: ActorStore, did: DidString) => {
  await store.create(
    did,
    await Secp256k1Keypair.create({ exportable: true }),
    await P256Keypair.create({ exportable: true }),
  )
  await store.transact(did, (txn) => txn.repo.createRepo([]))
}

describe('actor store deletion', () => {
  it('hides a store from requests at once', async ({ destroyStore: store }) => {
    const did = 'did:example:hidden' as DidString
    await createAccountIn(store, did)
    const { directory } = await store.getLocation(did)
    await fs.utimes(directory, 0, 0)

    const hidden = await store.hide(did)

    expect(await store.exists(did)).toBe(false)
    await expect(store.read(did, async () => {})).rejects.toThrow(
      'Repo not found',
    )
    await expect(store.keypair(did)).rejects.toThrow('ENOENT')
    expect(await fileExists(path.join(hidden, 'store.sqlite'))).toBe(true)
    expect(await store.hiddenAt(did)).toBeGreaterThan(Date.now() - MINUTE)
    await expect(store.hide(did)).resolves.toBe(hidden)
  })

  it('hides a store already stamped, should hiding stop after the rename', async ({
    destroyStore: store,
  }) => {
    const did = 'did:example:interrupted' as DidString
    await createAccountIn(store, did)
    const { directory } = await store.getLocation(did)
    await fs.utimes(directory, 0, 0)
    const hidden = path.join(store.deletedDir, did)
    const utimes = fs.utimes
    // Stops right after the rename, as a process killed there would
    using _utimes = vi
      .spyOn(fs, 'utimes')
      .mockImplementation(async (target, atime, mtime) => {
        if (target === hidden) throw new Error('killed')
        await utimes(target, atime, mtime)
      })

    await expect(store.hide(did)).rejects.toThrow('killed')

    expect(await store.hiddenAt(did)).toBeGreaterThan(Date.now() - MINUTE)
  })

  it('makes hiding a store durable', async ({ destroyStore: store }) => {
    const did = 'did:example:durable' as DidString
    await createAccountIn(store, did)
    const { directory } = await store.getLocation(did)
    using open = vi.spyOn(fs, 'open')

    await store.hide(did)

    const synced = open.mock.calls.map(([dir]) => dir)
    expect(synced).toContain(store.deletedDir)
    expect(synced).toContain(path.dirname(directory))
  })

  it('syncs a store hidden again, should the first hiding have stopped', async ({
    destroyStore: store,
  }) => {
    const did = 'did:example:unsynced' as DidString
    await createAccountIn(store, did)
    await store.hide(did)
    using open = vi.spyOn(fs, 'open')

    await store.hide(did)

    expect(open.mock.calls.map(([dir]) => dir)).toContain(store.deletedDir)
  })

  it('hides a store created while hiding found none', async ({
    destroyStore: store,
  }) => {
    const did = 'did:example:appeared' as DidString
    const { directory, keyLocation } = await store.getLocation(did)
    const utimes = fs.utimes
    // The store is created right after hiding looked for it
    using _utimes = vi
      .spyOn(fs, 'utimes')
      .mockImplementationOnce(async (target) => {
        await fs.mkdir(directory, { recursive: true })
        await fs.writeFile(keyLocation, 'new key')
        throw Object.assign(new Error(`ENOENT: ${target}`), { code: 'ENOENT' })
      })
      .mockImplementation(utimes)
    using open = vi.spyOn(fs, 'open')

    const hidden = await store.hide(did)

    expect(open.mock.calls.map(([dir]) => dir)).toEqual(
      expect.arrayContaining([
        store.deletedDir,
        path.dirname(directory),
        hidden,
      ]),
    )
    expect(await fileExists(directory)).toBe(false)
    const [moved] = await fs.readdir(hidden)
    expect(await readFile(path.join(hidden, moved, 'key'), 'utf8')).toBe(
      'new key',
    )
  })

  it('keeps the time a store was hidden at when hidden again', async ({
    destroyStore: store,
  }) => {
    const did = 'did:example:retried' as DidString
    await createAccountIn(store, did)
    const hidden = await store.hide(did)
    await fs.utimes(hidden, 0, 0)

    await store.hide(did)

    expect(await store.hiddenAt(did)).toBe(0)
  })

  it('refuses to create a store while its deletion is pending', async ({
    destroyStore: store,
  }) => {
    const did = 'did:example:pending' as DidString
    await createAccountIn(store, did)
    await store.hide(did)

    expect(await store.isDeleting(did)).toBe(true)
    expect(await store.listHidden()).toContain(did)
    await expect(createAccountIn(store, did)).rejects.toThrow(
      'This account is still being deleted',
    )
  })

  it('refuses a store whose deletion started while it was created', async ({
    destroyStore: store,
  }) => {
    const did = 'did:example:racing' as DidString
    await createAccountIn(store, did)
    await store.hide(did)
    // As if the deletion hid it right after create() checked
    using _check = vi.spyOn(store, 'isDeleting').mockResolvedValueOnce(false)

    await expect(createAccountIn(store, did)).rejects.toThrow(
      'This account is still being deleted',
    )

    const { directory } = await store.getLocation(did)
    expect(await fileExists(directory)).toBe(false)
  })

  it('hides a store beside what an earlier deletion of the DID left', async ({
    destroyStore: store,
  }) => {
    const did = 'did:example:recreated' as DidString
    await createAccountIn(store, did)
    await store.hide(did)
    // As a release that ignores hidden stores re-creates it
    const { directory, keyLocation } = await store.getLocation(did)
    await fs.mkdir(directory)
    await fs.writeFile(keyLocation, 'new key')

    const hidden = await store.hide(did)

    expect(await fileExists(directory)).toBe(false)
    expect(await fileExists(path.join(hidden, 'store.sqlite'))).toBe(true)
    const [moved] = (await fs.readdir(hidden, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(hidden, entry.name))
    expect(await readFile(path.join(moved, 'key'), 'utf8')).toBe('new key')
    await store.removeHidden(did)
    expect(await store.isDeleting(did)).toBe(false)
  })

  it('keeps retrying the blobs of an account whose store is gone', async ({
    destroyStore: store,
    blobstore,
  }) => {
    const did = 'did:example:gone' as DidString
    await createAccountIn(store, did)
    const { directory } = await store.getLocation(did)
    await rm(directory, { recursive: true })
    blobstore.deleteAll.mockRejectedValueOnce(new Error('blob store down'))

    await store.hide(did)
    await expect(store.destroy(did)).rejects.toThrow('blob store down')

    expect(await store.listHidden()).toContain(did)
    await store.destroy(did)
    expect(blobstore.deleteAll).toHaveBeenCalledTimes(2)
    expect(await store.isDeleting(did)).toBe(false)
  })

  it('never removes a store that is not hidden', async ({
    destroyStore: store,
    blobstore,
  }) => {
    const did = 'did:example:live' as DidString
    await createAccountIn(store, did)

    await store.removeHidden(did)

    expect(blobstore.deleteAll).not.toHaveBeenCalled()
    expect(await store.exists(did)).toBe(true)
  })

  it('runs one removal of an account at a time', async ({
    destroyStore: store,
    blobstore,
  }) => {
    const did = 'did:example:claimed' as DidString
    await createAccountIn(store, did)
    await store.hide(did)
    const gate = Promise.withResolvers<void>()
    blobstore.deleteAll.mockImplementationOnce(() => gate.promise)

    const first = store.removeHidden(did)
    await vi.waitFor(() => expect(blobstore.deleteAll).toHaveBeenCalled())

    await expect(store.removeHidden(did)).resolves.toBe(false)
    expect(await store.isDeleting(did)).toBe(true)
    gate.resolve()
    await expect(first).resolves.toBe(true)
    expect(blobstore.deleteAll).toHaveBeenCalledOnce()
    expect(await store.isDeleting(did)).toBe(false)
  })

  it('releases its claim when a removal fails', async ({
    destroyStore: store,
    blobstore,
  }) => {
    const did = 'did:example:failing' as DidString
    await createAccountIn(store, did)
    await store.hide(did)
    blobstore.deleteAll.mockRejectedValueOnce(new Error('blob store down'))

    await expect(store.removeHidden(did)).rejects.toThrow('blob store down')

    await expect(store.removeHidden(did)).resolves.toBe(true)
  })

  it('releases the claim of a removal whose process stopped', async ({
    destroyStore: store,
  }) => {
    const did = 'did:example:abandoned' as DidString
    await createAccountIn(store, did)
    await store.hide(did)
    // As a process killed during the removal leaves it
    const claim = path.join(store.removingDir, did)
    await fs.mkdir(claim, { recursive: true })
    await expect(store.removeHidden(did)).resolves.toBe(false)

    await store.releaseAbandonedClaims()
    expect(await fileExists(claim)).toBe(true)
    await fs.utimes(claim, 0, 0)
    await store.releaseAbandonedClaims()

    await expect(store.removeHidden(did)).resolves.toBe(true)
  })

  it('destroys an account whose store has no schema', async ({
    destroyStore: store,
    blobstore,
  }) => {
    const did = 'did:example:corrupt' as DidString
    await createAccountIn(store, did)
    const { directory, dbLocation } = await store.getLocation(did)
    await rm(`${dbLocation}-wal`, { force: true })
    await rm(`${dbLocation}-shm`, { force: true })
    await fs.writeFile(dbLocation, '')

    await store.destroy(did)

    expect(blobstore.deleteAll).toHaveBeenCalledOnce()
    expect(await fileExists(directory)).toBe(false)
    expect(await fileExists(path.join(store.deletedDir, did))).toBe(false)
  })
})
