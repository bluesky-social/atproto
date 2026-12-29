import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Readable } from 'node:stream'
import {
  aggregateErrors,
  chunkArray,
  fileExists,
  isErrnoException,
  rmIfExists,
} from '@atproto/common'
import { randomStr } from '@atproto/crypto'
import type { Cid } from '@atproto/lex-data'
import {
  BlobNotFoundError,
  type BlobStore,
  type BlobStoreCreator,
} from '@atproto/repo'
import { blobStoreLogger as log } from './logger.js'

export class DiskBlobStore implements BlobStore {
  constructor(
    public did: string,
    public location: string,
    public tmpLocation: string,
    public quarantineLocation: string,
  ) {}

  static creator(
    location: string,
    tmpLocation?: string,
    quarantineLocation?: string,
  ): BlobStoreCreator {
    const tmp = tmpLocation || path.join(location, 'tempt')
    const quarantine = quarantineLocation || path.join(location, 'quarantine')
    const creator = (did: string): BlobStore => {
      return new DiskBlobStore(did, location, tmp, quarantine)
    }
    Object.defineProperty(creator, Symbol.asyncDispose, {
      value: async () => {
        // no-op
      },
    })
    return creator as BlobStoreCreator
  }

  private async ensureDir() {
    await fs.mkdir(path.join(this.location, this.did), { recursive: true })
  }

  private async ensureTemp() {
    await fs.mkdir(path.join(this.tmpLocation, this.did), { recursive: true })
  }

  private async ensureQuarantine() {
    await fs.mkdir(path.join(this.quarantineLocation, this.did), {
      recursive: true,
    })
  }

  private genKey() {
    return randomStr(32, 'base32')
  }

  getTmpPath(key: string): string {
    return path.join(this.tmpLocation, this.did, key)
  }

  getStoredPath(cid: Cid): string {
    return path.join(this.location, this.did, cid.toString())
  }

  getQuarantinePath(cid: Cid): string {
    return path.join(this.quarantineLocation, this.did, cid.toString())
  }

  async hasTemp(key: string): Promise<boolean> {
    return fileExists(this.getTmpPath(key))
  }

  async hasStored(cid: Cid): Promise<boolean> {
    return fileExists(this.getStoredPath(cid))
  }

  async putTemp(
    bytes: Uint8Array | Iterable<Uint8Array> | AsyncIterable<Uint8Array>,
  ): Promise<string> {
    await this.ensureTemp()
    const key = this.genKey()
    await fs.writeFile(this.getTmpPath(key), bytes)
    return key
  }

  async makePermanent(key: string, cid: Cid): Promise<void> {
    await this.ensureDir()
    const tmpPath = this.getTmpPath(key)
    const storedPath = this.getStoredPath(cid)
    const alreadyHas = await this.hasStored(cid)
    if (!alreadyHas) {
      const data = await fs.readFile(tmpPath)
      await fs.writeFile(storedPath, data)
    }
    try {
      await fs.rm(tmpPath)
    } catch (err) {
      log.error({ err, tmpPath }, 'could not delete file from temp storage')
    }
  }

  async putPermanent(
    cid: Cid,
    bytes: Uint8Array | Iterable<Uint8Array> | AsyncIterable<Uint8Array>,
  ): Promise<void> {
    await this.ensureDir()
    await fs.writeFile(this.getStoredPath(cid), bytes)
  }

  async quarantine(cid: Cid): Promise<void> {
    await this.ensureQuarantine()
    try {
      await fs.rename(this.getStoredPath(cid), this.getQuarantinePath(cid))
    } catch (err) {
      throw translateErr(err)
    }
  }

  async unquarantine(cid: Cid): Promise<void> {
    await this.ensureDir()
    try {
      await fs.rename(this.getQuarantinePath(cid), this.getStoredPath(cid))
    } catch (err) {
      throw translateErr(err)
    }
  }

  async getBytes(cid: Cid): Promise<Uint8Array> {
    try {
      return await fs.readFile(this.getStoredPath(cid))
    } catch (err) {
      throw translateErr(err)
    }
  }

  async getStream(cid: Cid): Promise<Readable> {
    const path = this.getStoredPath(cid)
    const exists = await fileExists(path)
    if (!exists) {
      throw new BlobNotFoundError()
    }
    return createReadStream(path)
  }

  async delete(cid: Cid): Promise<void> {
    await rmIfExists(this.getStoredPath(cid))
  }

  async deleteMany(cids: Cid[]): Promise<void> {
    const errors: unknown[] = []
    for (const chunk of chunkArray(cids, 500)) {
      await Promise.all(
        chunk.map((cid) =>
          this.delete(cid).catch((err) => {
            log.error({ err, cid: cid.toString() }, 'error deleting blob')
            errors.push(err)
          }),
        ),
      )
    }
    if (errors.length) throw aggregateErrors(errors)
  }

  async deleteAll(options?: { signal?: AbortSignal }): Promise<void> {
    for (const location of [
      this.location,
      this.tmpLocation,
      this.quarantineLocation,
    ]) {
      const directory = path.join(location, this.did)
      // One blob at a time, so that the signal stops it early
      for (const name of await readdirIfExists(directory)) {
        options?.signal?.throwIfAborted()
        await rmIfExists(path.join(directory, name), true)
      }
      options?.signal?.throwIfAborted()
      await rmIfExists(directory, true)
    }
  }

  async [Symbol.asyncDispose]() {
    // No resources to clean up for the disk blob store.
  }
}

const readdirIfExists = async (directory: string): Promise<string[]> => {
  try {
    return await fs.readdir(directory)
  } catch (err) {
    if (isErrnoException(err) && err.code === 'ENOENT') return []
    throw err
  }
}

const translateErr = (err: unknown): BlobNotFoundError | unknown => {
  if (isErrnoException(err) && err.code === 'ENOENT') {
    return new BlobNotFoundError()
  }
  return err
}
