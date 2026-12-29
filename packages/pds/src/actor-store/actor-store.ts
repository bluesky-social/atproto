import assert from 'node:assert'
import { randomUUID } from 'node:crypto'
import fs, { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { sql } from 'kysely'
import { MINUTE, fileExists, readIfExists, rmIfExists } from '@atproto/common'
import * as crypto from '@atproto/crypto'
import type { ExportableKeypair, Keypair } from '@atproto/crypto'
import type { DidString } from '@atproto/lex-schema'
import { InternalServerError, InvalidRequestError } from '@atproto/xrpc-server'
import type { ActorStoreConfig } from '../config/index.js'
import { MIGRATION_TABLE, retrySqlite } from '../db/index.js'
import { events } from '../events.js'
import { pdsLogger } from '../logger.js'
import { ActorStoreReader } from './actor-store-reader.js'
import type { ActorStoreResources } from './actor-store-resources.js'
import { ActorStoreTransactor } from './actor-store-transactor.js'
import { ActorStoreWriter } from './actor-store-writer.js'
import { type ActorDb, getDb, getMigrator } from './db/index.js'
import { LATEST_ACTOR_MIGRATION } from './db/latest.js'

export class ActorStore {
  reservedSigningKeyDir: string
  reservedKemKeyDir: string
  // Directories of accounts being deleted, out of reach of requests
  deletedDir: string
  // One claim per DID whose data a process is removing
  removingDir: string

  constructor(
    public cfg: ActorStoreConfig,
    public resources: ActorStoreResources,
  ) {
    // @NOTE /reserved_keys dir holds signing keys only. The name predates KEM
    // keys, and is kept so that reservations made before an upgrade survive it.
    this.reservedSigningKeyDir = path.join(cfg.directory, 'reserved_keys')
    this.reservedKemKeyDir = path.join(cfg.directory, 'reserved_kem_keys')
    this.deletedDir = path.join(cfg.directory, 'deleted')
    this.removingDir = path.join(cfg.directory, 'removing')
  }

  async getLocation(did: string) {
    assertSafePathPart(did)
    const didHash = await crypto.sha256Hex(did)
    const directory = path.join(this.cfg.directory, didHash.slice(0, 2), did)
    const dbLocation = path.join(directory, `store.sqlite`)
    // @NOTE The signing key's file name predates KEM keys
    const keyLocation = path.join(directory, `key`)
    const kemKeyLocation = path.join(directory, `kem_key`)
    return { directory, dbLocation, keyLocation, kemKeyLocation }
  }

  async exists(did: string): Promise<boolean> {
    const location = await this.getLocation(did)
    return await fileExists(location.dbLocation)
  }

  async kemKeypair(did: string): Promise<crypto.P256Keypair | undefined> {
    const { kemKeyLocation } = await this.getLocation(did)
    return loadKemKey(kemKeyLocation)
  }

  // A DID doc must never name a KEM key we do not hold, so the key file is
  // written once and never overwritten. The account's directory must already
  // exist: this must not leave a key behind for an account that is gone.
  async ensureKemKeypair(did: string): Promise<crypto.P256Keypair> {
    const { kemKeyLocation } = await this.getLocation(did)
    const existing = await loadKemKey(kemKeyLocation)
    if (existing) return existing
    try {
      return await writeKemKeyNoClobber(
        kemKeyLocation,
        await crypto.P256Keypair.create({ exportable: true }),
      )
    } catch (err) {
      // The write never creates the account's directory
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        throw new Error('Cannot create a kem key: the account has no store')
      }
      throw err
    }
  }

  async keypair(did: string): Promise<Keypair> {
    const { keyLocation } = await this.getLocation(did)
    const privKey = await fs.readFile(keyLocation)
    return crypto.Secp256k1Keypair.import(privKey)
  }

  async openDb(did: DidString): Promise<ActorDb> {
    const { dbLocation } = await this.getLocation(did)
    const db = await this.openExisting(dbLocation)

    // run a simple select with retry logic to ensure the db is ready (not in wal recovery mode).
    // synchronous is per-connection and its pragma can hit the same busy error, so it shares the retry.
    try {
      const migrated = await retrySqlite(async () => {
        if (this.cfg.synchronousFull) {
          await db.ensureSynchronousFull()
        }
        // the one cheap read: it surfaces wal recovery, and tells us whether
        // this store is behind the latest migration
        return atLatestMigration(db)
      })
      if (!migrated) {
        await getMigrator(db).migrateToLatestOrThrow()
      }
    } catch (err) {
      const unreadable = !(await hasMigrationTable(db).catch(() => true))
      await db.close()
      if (unreadable) {
        events.actorStoreUnreadable(did)
        throw new InternalServerError('Actor store is unreadable', undefined, {
          cause: err,
        })
      }
      throw err
    }

    return db
  }

  /** Whether the store is at the latest migration. Does not migrate it. */
  async isMigrated(did: string): Promise<boolean> {
    const { dbLocation } = await this.getLocation(did)
    await using db = await this.openExisting(dbLocation)
    return await retrySqlite(() => atLatestMigration(db))
  }

  // Only create() makes a store. Opening one that a deletion just removed
  // must fail, rather than leave an empty store in its place.
  private async openExisting(dbLocation: string): Promise<ActorDb> {
    try {
      return getDb(dbLocation, {
        disableWalAutoCheckpoint: this.cfg.disableWalAutoCheckpoint,
      })
    } catch (err) {
      if (await fileExists(dbLocation)) throw err
      throw new InvalidRequestError('Repo not found', 'NotFound')
    }
  }

  async read<T>(
    did: DidString,
    fn: (fn: ActorStoreReader) => T | PromiseLike<T>,
  ) {
    await using db = await this.openDb(did)
    const getKeypair = () => this.keypair(did)
    await using reader = new ActorStoreReader(
      did,
      db,
      this.resources,
      getKeypair,
    )
    return await fn(reader)
  }

  async transact<T>(
    did: DidString,
    fn: (transactor: ActorStoreTransactor) => T | PromiseLike<T>,
  ) {
    const keypair = await this.keypair(did)
    await using db = await this.openDb(did)
    return await db.transaction(async (dbTxn) => {
      await using transactor = new ActorStoreTransactor(
        did,
        dbTxn,
        keypair,
        this.resources,
      )
      return await fn(transactor)
    })
  }

  async writeNoTransaction<T>(
    did: DidString,
    fn: (writer: ActorStoreWriter) => T | PromiseLike<T>,
  ) {
    const keypair = await this.keypair(did)
    await using db = await this.openDb(did)
    await using writer = new ActorStoreWriter(did, db, keypair, this.resources)
    return await fn(writer)
  }

  async create(
    did: string,
    keypair: ExportableKeypair,
    kemKeypair: ExportableKeypair,
  ) {
    const { directory, dbLocation, keyLocation, kemKeyLocation } =
      await this.getLocation(did)
    // Its blobs are being deleted by DID, and the new account's would be too
    if (await this.isDeleting(did)) {
      throw new InvalidRequestError(
        'This account is still being deleted, try again later',
        'AccountDeletionPending',
      )
    }
    // ensure subdir exists
    await mkdir(directory, { recursive: true })
    const exists = await fileExists(dbLocation)
    if (exists) {
      throw new InvalidRequestError('Repo already exists', 'AlreadyExists')
    }
    // A kem key with no store beside it is the orphan of a failed create and
    // was never published: replace it with the caller's key.
    await rmIfExists(kemKeyLocation)
    const privKey = await keypair.export()
    await fs.writeFile(keyLocation, privKey)
    const storedKem = await writeKemKeyNoClobber(kemKeyLocation, kemKeypair)
    assert(
      storedKem.did() === kemKeypair.did(),
      'a different kem key is already stored for this account',
    )

    const db: ActorDb = getDb(dbLocation, {
      disableWalAutoCheckpoint: this.cfg.disableWalAutoCheckpoint,
      create: true,
    })
    try {
      await db.ensureWal()
      if (this.cfg.synchronousFull) {
        await retrySqlite(() => db.ensureSynchronousFull())
      }
      const migrator = getMigrator(db)
      await migrator.migrateToLatestOrThrow()
    } finally {
      await db.close()
    }
    // A deletion that hid the DID meanwhile wins, rather than leave this
    // store beside its hidden one
    if (await this.isDeleting(did)) {
      await rmIfExists(directory, true)
      throw new InvalidRequestError(
        'This account is still being deleted, try again later',
        'AccountDeletionPending',
      )
    }
  }

  /**
   * Moves the account's directory out of reach, in one rename: from then on
   * its store can't be opened, and a removal that fails part way leaves
   * nothing a request could open. Idempotent. Stamps the hidden directory's
   * mtime, which {@link ActorStore.hiddenAt} reads. Returns where it now is.
   */
  async hide(did: DidString): Promise<string> {
    const { directory } = await this.getLocation(did)
    const hidden = this.hiddenLocation(did)
    await mkdir(this.deletedDir, { recursive: true })
    const now = new Date()
    // The directories whose entries changed
    let changed: string[]
    try {
      // Stamped before the rename, which keeps a directory's mtime, so that a
      // store is never hidden with the time it was last written at
      await fs.utimes(directory, now, now)
      await fs.rename(directory, hidden)
      changed = [path.dirname(directory), this.deletedDir]
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code === 'ENOENT') {
        if (await fileExists(hidden)) {
          // Already hidden: it keeps the time it was hidden at. The attempt
          // that hid it may have stopped before syncing.
          await syncDirectory(this.deletedDir)
          return hidden
        }
        // Gone: the hidden directory still records that the account's blobs
        // are left to delete. A store created meanwhile, before the hidden
        // directory existed to refuse it, goes inside.
        await mkdir(hidden, { recursive: true })
        changed = [this.deletedDir]
        try {
          await fs.rename(directory, path.join(hidden, randomUUID()))
          changed.push(path.dirname(directory), hidden)
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err
        }
      } else if (code === 'ENOTEMPTY' || code === 'EEXIST') {
        // Left over from an earlier deletion of this DID, then re-created by
        // a release that ignores hidden stores. Moved inside the hidden one,
        // still in one rename, so that the hidden directory never goes away.
        await fs.rename(directory, path.join(hidden, randomUUID()))
        changed = [path.dirname(directory), hidden]
      } else {
        throw err
      }
    }
    // The hidden directory is the only record that the account's data is
    // left to remove, so it must survive a crash
    for (const dir of changed) await syncDirectory(dir)
    await fs.utimes(hidden, now, now)
    return hidden
  }

  /**
   * Whether the DID's deletion is still in progress: its store is hidden, or a
   * removal of its data holds a claim. Its re-creation is refused meanwhile.
   */
  async isDeleting(did: string): Promise<boolean> {
    return (
      (await fileExists(this.hiddenLocation(did))) ||
      (await fileExists(this.claimLocation(did)))
    )
  }

  /**
   * When the account's store was last hidden, or the hidden directory last
   * changed. Undefined if its store isn't hidden.
   */
  async hiddenAt(did: string): Promise<number | undefined> {
    try {
      return (await fs.stat(this.hiddenLocation(did))).mtimeMs
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return undefined
      throw err
    }
  }

  /**
   * When the account's store directory last changed: when the store was
   * created, or last opened, as SQLite creates and removes its WAL files.
   * Undefined if it has no store.
   */
  async changedAt(did: string): Promise<number | undefined> {
    const { directory } = await this.getLocation(did)
    try {
      return (await fs.stat(directory)).mtimeMs
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return undefined
      throw err
    }
  }

  /** The DIDs whose store is hidden, with their data still to remove. */
  async listHidden(): Promise<DidString[]> {
    try {
      return (await fs.readdir(this.deletedDir)) as DidString[]
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return []
      throw err
    }
  }

  private hiddenLocation(did: string): string {
    assertSafePathPart(did)
    return path.join(this.deletedDir, did)
  }

  private claimLocation(did: string): string {
    assertSafePathPart(did)
    return path.join(this.removingDir, did)
  }

  /**
   * Deletes the account's store, keys and blobs. Safe to retry until it
   * succeeds, and never needs the store to be readable.
   */
  async destroy(did: DidString) {
    await this.hide(did)
    await this.removeHidden(did)
  }

  /**
   * Deletes a hidden store and the account's blobs, and nothing if the
   * account's store isn't hidden: a sweep working from an outdated listing
   * must not reach a store created since. Resolves false when there was
   * nothing to remove, or another removal of the DID is running.
   */
  async removeHidden(
    did: DidString,
    options?: { signal?: AbortSignal },
  ): Promise<boolean> {
    const hidden = this.hiddenLocation(did)
    const claim = this.claimLocation(did)
    // One removal per DID at a time, across the processes sharing the
    // stores: another one, still deleting by DID prefix after this one
    // finished, would delete the blobs of an account created since
    await mkdir(this.removingDir, { recursive: true })
    try {
      await fs.mkdir(claim)
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') return false
      throw err
    }
    // Refreshed while it runs, so that it isn't taken for abandoned
    let refreshed = Promise.resolve()
    const refresh = setInterval(() => {
      refreshed = refreshed.then(() => touch(claim))
    }, CLAIM_REFRESH_MS)
    try {
      // Removed by an earlier claim since this one's caller listed it
      if (!(await fileExists(hidden))) return false
      await using blobstore = this.resources.blobstore(did)
      await blobstore.deleteAll(options)
      await rmIfExists(hidden, true)
      return true
    } finally {
      clearInterval(refresh)
      await refreshed
      await rmIfExists(claim, true)
    }
  }

  /** Releases the claims of removals whose process stopped. */
  async releaseAbandonedClaims(): Promise<void> {
    let dids: string[]
    try {
      dids = await fs.readdir(this.removingDir)
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return
      throw err
    }
    for (const did of dids) {
      const claim = this.claimLocation(did)
      const stat = await fs.stat(claim).catch(() => undefined)
      if (stat && Date.now() - stat.mtimeMs > CLAIM_TIMEOUT_MS) {
        await rmIfExists(claim, true)
      }
    }
  }

  async reserveSigningKeypair(did?: string): Promise<string> {
    let keyLoc: string | undefined
    if (did) {
      assertSafePathPart(did)
      keyLoc = path.join(this.reservedSigningKeyDir, did)
      const maybeKey = await loadKey(keyLoc)
      if (maybeKey) {
        return maybeKey.did()
      }
    }
    const keypair = await crypto.Secp256k1Keypair.create({ exportable: true })
    const keyDid = keypair.did()
    keyLoc = keyLoc ?? path.join(this.reservedSigningKeyDir, keyDid)
    await mkdir(this.reservedSigningKeyDir, { recursive: true })
    await fs.writeFile(keyLoc, await keypair.export())
    return keyDid
  }

  async getReservedSigningKeypair(
    signingKeyOrDid: string,
  ): Promise<ExportableKeypair | undefined> {
    assertSafePathPart(signingKeyOrDid)
    return loadKey(path.join(this.reservedSigningKeyDir, signingKeyOrDid))
  }

  // Written no-clobber: a genesis op may name the key as soon as it's returned
  async reserveKemKeypair(did?: string): Promise<string> {
    let keyLoc: string | undefined
    if (did) {
      assertSafePathPart(did)
      keyLoc = path.join(this.reservedKemKeyDir, did)
      const maybeKey = await loadKemKey(keyLoc)
      if (maybeKey) {
        return maybeKey.did()
      }
    }
    const keypair = await crypto.P256Keypair.create({ exportable: true })
    keyLoc = keyLoc ?? path.join(this.reservedKemKeyDir, keypair.did())
    await mkdir(this.reservedKemKeyDir, { recursive: true })
    const stored = await writeKemKeyNoClobber(keyLoc, keypair)
    return stored.did()
  }

  // A reservation is filed under the account's DID if one was given, else
  // under the KEM public key (did:key), like reserved signing keys
  async getReservedKemKeypair(
    kemKeyOrDid: string,
  ): Promise<ExportableKeypair | undefined> {
    assertSafePathPart(kemKeyOrDid)
    return loadKemKey(path.join(this.reservedKemKeyDir, kemKeyOrDid))
  }

  /** Clears the account's reservations, filed under its DID or under each key. */
  async clearReservedKeys(
    did: string,
    keys: { signingKey: string; kemKey: string },
  ) {
    assertSafePathPart(did)
    assertSafePathPart(keys.signingKey)
    assertSafePathPart(keys.kemKey)
    await Promise.all([
      rmIfExists(path.join(this.reservedSigningKeyDir, did)),
      rmIfExists(path.join(this.reservedSigningKeyDir, keys.signingKey)),
      rmIfExists(path.join(this.reservedKemKeyDir, did)),
      rmIfExists(path.join(this.reservedKemKeyDir, keys.kemKey)),
    ])
  }

  async storePlcOp(did: string, op: Uint8Array) {
    const { directory } = await this.getLocation(did)
    const opLoc = path.join(directory, `did-op`)
    await fs.writeFile(opLoc, op)
  }

  async getPlcOp(did: string): Promise<Uint8Array> {
    const { directory } = await this.getLocation(did)
    const opLoc = path.join(directory, `did-op`)
    return await fs.readFile(opLoc)
  }

  async clearPlcOp(did: string) {
    const { directory } = await this.getLocation(did)
    const opLoc = path.join(directory, `did-op`)
    await rmIfExists(opLoc)
  }
}

// Migrations are additive and run in order, so a store at or past ours has run
// ours. A lookup by name avoids comparing names, unlike `order by name`.
// Kysely's Migrator.getMigrations() would read every row after checking the
// table exists: two queries where opening a store gets one.
const atLatestMigration = async (db: ActorDb): Promise<boolean> => {
  const result = await sql<{ name: string }>`
    select name from ${sql.table(MIGRATION_TABLE)}
    where name = ${LATEST_ACTOR_MIGRATION}
  `.execute(db.db)
  // an empty table is treated as behind, and left to the migrator
  return result.rows.length > 0
}

const hasMigrationTable = async (db: ActorDb): Promise<boolean> => {
  const result = await sql`
    select 1 from sqlite_master
    where type = 'table' and name = ${MIGRATION_TABLE}
  `.execute(db.db)
  return result.rows.length > 0
}

const loadKey = async (loc: string): Promise<ExportableKeypair | undefined> => {
  const privKey = await readIfExists(loc)
  if (!privKey) return undefined
  return crypto.Secp256k1Keypair.import(privKey, { exportable: true })
}

const loadKemKey = async (
  loc: string,
): Promise<crypto.P256Keypair | undefined> => {
  const privKey = await readIfExists(loc)
  if (!privKey) return undefined
  return crypto.P256Keypair.import(privKey, { exportable: true })
}

// Appears whole or not at all (tmp + link), and never replaces an existing
// file: on conflict the winner's key is returned. `rename` is deliberately
// not used since it would overwrite. The tmp file sits beside `loc`, since a
// hard link can't cross filesystems.
const writeKemKeyNoClobber = async <K extends ExportableKeypair>(
  loc: string,
  keypair: K,
): Promise<K | crypto.P256Keypair> => {
  const tmp = `${loc}.${randomUUID()}.tmp`
  try {
    const handle = await fs.open(tmp, 'wx')
    try {
      await handle.writeFile(await keypair.export())
      await handle.sync()
    } finally {
      await handle.close()
    }
    try {
      await fs.link(tmp, loc)
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') throw err
      const winner = await loadKemKey(loc)
      assert(winner, 'kem key vanished after EEXIST')
      return winner
    }
    // make the new directory entry durable
    await syncDirectory(path.dirname(loc))
    return keypair
  } finally {
    // Neither fail a write that succeeded nor mask the error of one that didn't
    await rmIfExists(tmp).catch((err) => {
      pdsLogger.warn({ err, tmp }, 'failed to clean up tmp kem key file')
    })
  }
}

// A removal's claim is refreshed this often, and taken for abandoned once
// it hasn't been for that long. Processes sharing the stores share a clock,
// so only a removal stalled for that long can overlap with the next one: the
// deletion by DID prefix can't check that it still holds the claim. A claim
// is known by its path alone, so a removal that outlived its claim, or two
// sweeps releasing the same abandoned one, can also remove a newer claim,
// and let the DID be re-created while that removal still deletes its blobs.
const CLAIM_REFRESH_MS = MINUTE
const CLAIM_TIMEOUT_MS = 5 * MINUTE

// Never rejects: a claim may be gone already, once its removal is done
const touch = async (location: string): Promise<void> => {
  const now = new Date()
  await fs.utimes(location, now, now).catch((err) => {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return
    pdsLogger.warn({ err, location }, 'failed to refresh a removal claim')
  })
}

// Makes the changes to a directory's entries durable
const syncDirectory = async (dir: string): Promise<void> => {
  const handle = await fs.open(dir, 'r')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

function assertSafePathPart(part: string) {
  const normalized = path.normalize(part)
  assert(
    part === normalized &&
      !part.startsWith('.') &&
      !part.includes('/') &&
      !part.includes('\\'),
    `unsafe path part: ${part}`,
  )
}
