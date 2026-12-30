import fs, { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, test, vi } from 'vitest'
import { fileExists } from '@atproto/common'
import { DiskBlobStore } from './disk-blobstore.js'

const did = 'did:example:alice'

const it = test.extend('store', async ({}, { onCleanup }) => {
  const root = await mkdtemp(path.join(tmpdir(), 'disk-blobstore-'))
  onCleanup(() => rm(root, { recursive: true, force: true }))
  const store = new DiskBlobStore(
    did,
    path.join(root, 'blocks'),
    path.join(root, 'tmp'),
    path.join(root, 'quarantine'),
  )
  for (const location of [
    store.location,
    store.tmpLocation,
    store.quarantineLocation,
  ]) {
    await fs.mkdir(path.join(location, did), { recursive: true })
    for (const name of ['a', 'b']) {
      await fs.writeFile(path.join(location, did, name), name)
    }
  }
  return store
})

describe(DiskBlobStore, () => {
  it('deletes every blob of the account', async ({ store }) => {
    await store.deleteAll()

    for (const location of [
      store.location,
      store.tmpLocation,
      store.quarantineLocation,
    ]) {
      expect(await fileExists(path.join(location, did))).toBe(false)
    }
  })

  it('stops between blobs once its signal aborts', async ({ store }) => {
    const controller = new AbortController()
    const rm = fs.rm
    // Aborts once the first blob is deleted
    using _rm = vi
      .spyOn(fs, 'rm')
      .mockImplementation(async (target, options) => {
        await rm(target, options)
        controller.abort()
      })

    await expect(
      store.deleteAll({ signal: controller.signal }),
    ).rejects.toThrow('This operation was aborted')

    expect(await fs.readdir(path.join(store.location, did))).toHaveLength(1)
  })
})
