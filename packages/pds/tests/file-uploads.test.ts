import fs from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import * as uint8arrays from 'uint8arrays'
import { assert, describe, expect, vi } from 'vitest'
import { randomBytes } from '@atproto/crypto'
import { assetPath } from '@atproto/dev-env'
import { noAppViewTest, seedTest } from '@atproto/dev-infra/fixtures'
import {
  type TypedBlobRef,
  getBlobCidString,
  isTypedBlobRef,
} from '@atproto/lex-data'
import type { DiskBlobStore } from '../src/disk-blobstore.js'
import { app } from '../src/lexicons/index.js'
import { users } from './seeds/users.js'

const it = seedTest(async (sc) => {
  await sc.createAccount('alice', users.alice)
  await sc.createAccount('bob', users.bob)
}, noAppViewTest)
  .extend(
    'aliceDb',
    { scope: 'file' },
    async ({ network, sc }, { onCleanup }) => {
      const aliceDb = await network.pds.ctx.actorStore.openDb(sc.dids.alice)
      onCleanup(() => aliceDb.close())
      return aliceDb
    },
  )
  // The files that tests upload, for the tests after them.
  .extend(
    'uploads',
    { scope: 'file' },
    () =>
      ({}) as {
        smallBlob: TypedBlobRef
        smallFile: Uint8Array<ArrayBuffer>
        largeBlob: TypedBlobRef
        largeFile: Uint8Array<ArrayBuffer>
      },
  )

describe('file uploads', () => {
  it('handles client abort', async ({ network, sc }) => {
    const ctx = network.pds.ctx
    const { alice } = sc.dids
    const abortController = new AbortController()
    const { prototype } = ctx.blobstore('did:invalid')
      .constructor as typeof DiskBlobStore
    const putTemp = prototype.putTemp
    // @NOTE The prototype belongs to the dist module shared by every file in
    // the worker: `using` restores it even if the test fails.
    using _putTempSpy = vi
      .spyOn(prototype, 'putTemp')
      .mockImplementation(function (this: DiskBlobStore, ...args) {
        // Abort just as processing blob in packages/pds/src/services/repo/blobs.ts
        process.nextTick(() => abortController.abort())
        return putTemp.call(this, ...args)
      })
    const response = fetch(
      `${network.pds.url}/xrpc/com.atproto.repo.uploadBlob`,
      {
        method: 'post',
        body: Buffer.alloc(5000000), // Enough bytes to get some chunking going on
        signal: abortController.signal,
        headers: {
          ...sc.getHeaders(alice),
          'content-type': 'image/jpeg',
        },
      },
    )
    await expect(response).rejects.toThrow('operation was aborted')
    // This test would fail from an uncaught exception: this grace period gives time for that to surface
    await new Promise((res) => setTimeout(res, 10))
  })

  it('uploads files', async ({ network, sc, aliceDb, uploads }) => {
    const ctx = network.pds.ctx
    const client = network.pds.getClient()
    const { alice } = sc.dids
    uploads.smallFile = await fs.readFile(assetPath('key-portrait-small.jpg'))
    const res = await client.uploadBlob(uploads.smallFile, {
      headers: sc.getHeaders(alice),
      encoding: 'image/jpeg',
    })
    assert(isTypedBlobRef(res.body.blob))
    uploads.smallBlob = res.body.blob

    const found = await aliceDb.db
      .selectFrom('blob')
      .selectAll()
      .where('cid', '=', uploads.smallBlob.ref.toString())
      .executeTakeFirst()

    expect(found?.mimeType).toBe('image/jpeg')
    expect(found?.size).toBe(uploads.smallFile.length)
    expect(found?.tempKey).toBeDefined()
    const hasKey = await ctx.blobstore(alice).hasTemp(found?.tempKey as string)
    expect(hasKey).toBeTruthy()
  })

  it('can reference the file', async ({ sc, uploads }) => {
    const { alice } = sc.dids
    await sc.updateProfile(alice, {
      displayName: 'Alice',
      avatar: uploads.smallBlob,
    })
  })

  it('after being referenced, the file is moved to permanent storage', async ({
    network,
    sc,
    aliceDb,
    uploads,
  }) => {
    const ctx = network.pds.ctx
    const { alice } = sc.dids
    const found = await aliceDb.db
      .selectFrom('blob')
      .selectAll()
      .where('cid', '=', uploads.smallBlob.ref.toString())
      .executeTakeFirst()
    expect(found?.tempKey).toBeNull()
    const hasStored = ctx.blobstore(alice).hasStored(uploads.smallBlob.ref)
    expect(hasStored).toBeTruthy()
    const storedBytes = await ctx
      .blobstore(alice)
      .getBytes(uploads.smallBlob.ref)
    expect(uint8arrays.equals(uploads.smallFile, storedBytes)).toBeTruthy()
  })

  it('can fetch the file after being referenced', async ({
    network,
    sc,
    uploads,
  }) => {
    const client = network.pds.getClient()
    const { alice } = sc.dids
    const { headers, body } = await client.getBlob(
      alice,
      uploads.smallBlob.ref.toString(),
    )
    expect(headers.get('content-type')).toEqual('image/jpeg')
    expect(headers.get('content-security-policy')).toEqual(
      `default-src 'none'; sandbox`,
    )
    expect(headers.get('x-content-type-options')).toEqual('nosniff')
    expect(uint8arrays.equals(uploads.smallFile, body)).toBeTruthy()
  })

  it('does not allow referencing a file that is outside blob constraints', async ({
    network,
    sc,
    uploads,
  }) => {
    const client = network.pds.getClient()
    const { alice } = sc.dids
    uploads.largeFile = await fs.readFile(assetPath('hd-key.jpg'))
    const res = await client.uploadBlob(uploads.largeFile, {
      headers: sc.getHeaders(alice),
      encoding: 'image/jpeg',
    })
    assert(isTypedBlobRef(res.body.blob))
    uploads.largeBlob = res.body.blob

    const profilePromise = sc.updateProfile(alice, {
      avatar: uploads.largeBlob,
    })

    await expect(profilePromise).rejects.toThrow()
  })

  it('does not make a blob permanent if referencing failed', async ({
    network,
    sc,
    aliceDb,
    uploads,
  }) => {
    const ctx = network.pds.ctx
    const { alice } = sc.dids
    const found = await aliceDb.db
      .selectFrom('blob')
      .selectAll()
      .where('cid', '=', uploads.largeBlob.ref.toString())
      .executeTakeFirst()

    expect(found?.tempKey).toBeDefined()
    const hasTemp = await ctx.blobstore(alice).hasTemp(found?.tempKey as string)
    expect(hasTemp).toBeTruthy()
    const hasStored = await ctx
      .blobstore(alice)
      .hasStored(uploads.largeBlob.ref)
    expect(hasStored).toBeFalsy()
  })

  it('permits duplicate uploads of the same file', async ({
    network,
    sc,
    aliceDb,
  }) => {
    const client = network.pds.getClient()
    const { alice, bob } = sc.dids
    const file = await fs.readFile(assetPath('key-landscape-small.jpg'))
    const { body: uploadA } = await client.uploadBlob(file, {
      headers: sc.getHeaders(alice),
      encoding: 'image/jpeg',
    })
    const { body: uploadB } = await client.uploadBlob(file, {
      headers: sc.getHeaders(bob),
      encoding: 'image/jpeg',
    })
    expect(uploadA).toEqual(uploadB)

    await sc.updateProfile(alice, {
      displayName: 'Alice',
      avatar: uploadA.blob,
    })
    const profileA = await client.get(app.bsky.actor.profile, {
      repo: alice,
      rkey: 'self',
    })
    // @ts-expect-error "cid" is not documented as "com.atproto.repo.uploadBlob" output
    expect(profileA.value.avatar.cid).toEqual(uploadA.cid)
    await sc.updateProfile(bob, {
      displayName: 'Bob',
      avatar: uploadB.blob,
    })
    const profileB = await client.get(app.bsky.actor.profile, {
      repo: bob,
      rkey: 'self',
    })
    // @ts-expect-error "cid" is not documented as "com.atproto.repo.uploadBlob" output
    expect(profileB.value.avatar.cid).toEqual(uploadA.cid)
    const { body: uploadAfterPermanent } = await client.uploadBlob(file, {
      headers: sc.getHeaders(alice),
      encoding: 'image/jpeg',
    })
    expect(uploadAfterPermanent).toEqual(uploadA)
    const blob = await aliceDb.db
      .selectFrom('blob')
      .selectAll()
      .where('cid', '=', getBlobCidString(uploadAfterPermanent.blob))
      .executeTakeFirstOrThrow()
    expect(blob.tempKey).toEqual(null)
  })

  it('supports compression during upload', async ({ network, sc, uploads }) => {
    const client = network.pds.getClient()
    const { alice } = sc.dids
    const { body: uploaded } = await client.uploadBlob(
      gzipSync(uploads.smallFile),
      {
        encoding: 'image/jpeg',
        headers: {
          ...sc.getHeaders(alice),
          'content-encoding': 'gzip',
        },
      },
    )
    assert(isTypedBlobRef(uploaded.blob))
    expect(uploaded.blob.ref.equals(uploads.smallBlob.ref)).toBeTruthy()
  })

  it('corrects a bad mimetype', async ({ network, sc, aliceDb }) => {
    const client = network.pds.getClient()
    const { alice } = sc.dids
    const file = await fs.readFile(assetPath('key-landscape-large.jpg'))
    const res = await client.uploadBlob(file, {
      headers: sc.getHeaders(alice),
      encoding: 'video/mp4',
    })

    const found = await aliceDb.db
      .selectFrom('blob')
      .selectAll()
      .where('cid', '=', getBlobCidString(res.body.blob))
      .executeTakeFirst()

    expect(found?.mimeType).toBe('image/jpeg')
  })

  it('handles pngs', async ({ network, sc, aliceDb }) => {
    const client = network.pds.getClient()
    const { alice } = sc.dids
    const file = await fs.readFile(assetPath('at.png'))
    const res = await client.uploadBlob(file, {
      headers: sc.getHeaders(alice),
      encoding: 'image/png',
    })

    const found = await aliceDb.db
      .selectFrom('blob')
      .selectAll()
      .where('cid', '=', getBlobCidString(res.body.blob))
      .executeTakeFirst()

    expect(found?.mimeType).toBe('image/png')
  })

  it('handles unknown mimetypes', async ({ network, sc, aliceDb }) => {
    const client = network.pds.getClient()
    const { alice } = sc.dids
    const file = await randomBytes(20000)
    const res = await client.uploadBlob(file, {
      headers: sc.getHeaders(alice),
      encoding: 'test/fake',
    })

    const found = await aliceDb.db
      .selectFrom('blob')
      .selectAll()
      .where('cid', '=', getBlobCidString(res.body.blob))
      .executeTakeFirst()

    expect(found?.mimeType).toBe('test/fake')
  })

  it('handles text', async ({ network, sc, aliceDb }) => {
    const client = network.pds.getClient()
    const { alice } = sc.dids
    const file = 'hello world!'
    const res = await client.uploadBlob(file, {
      headers: sc.getHeaders(alice),
      encoding: 'text/plain',
    })

    const found = await aliceDb.db
      .selectFrom('blob')
      .selectAll()
      .where('cid', '=', getBlobCidString(res.body.blob))
      .executeTakeFirst()

    expect(found?.mimeType).toBe('text/plain')
  })

  it('handles json', async ({ network, sc, aliceDb }) => {
    const client = network.pds.getClient()
    const { alice } = sc.dids
    const file = '{"hello":"world"}'
    const res = await client.uploadBlob(file, {
      headers: sc.getHeaders(alice),
      encoding: 'application/json',
    })

    const found = await aliceDb.db
      .selectFrom('blob')
      .selectAll()
      .where('cid', '=', getBlobCidString(res.body.blob))
      .executeTakeFirst()

    expect(found?.mimeType).toBe('application/json')
  })
})
