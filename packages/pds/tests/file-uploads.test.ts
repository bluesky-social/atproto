import { once } from 'node:events'
import fs from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { gzipSync } from 'node:zlib'
import * as uint8arrays from 'uint8arrays'
import { assert, describe, expect, onTestFinished, vi } from 'vitest'
import { S3BlobStore } from '@atproto/aws'
import { assetPath } from '@atproto/dev-env'
import {
  type TypedBlobRef,
  getBlobCidString,
  isTypedBlobRef,
} from '@atproto/lex-data'
import type { DiskBlobStore } from '../src/disk-blobstore.js'
import { app, com } from '../src/lexicons/index.js'
import { noAppViewTestWithSeed } from './_fixtures.js'
import { users } from './seeds/users.js'

const it = noAppViewTestWithSeed(async (sc) => {
  await sc.createAccount('alice', users.alice)
  await sc.createAccount('bob', users.bob)
})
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

  describe('S3 downloads', () => {
    it('redirects to a presigned URL and clients can follow it', async ({
      network,
      sc,
      uploads,
    }) => {
      const ctx = network.pds.ctx
      const client = network.pds.getClient()
      const { alice } = sc.dids
      const { smallBlob, smallFile } = uploads
      const requests: string[] = []
      await using s3 = createServer((req, res) => {
        requests.push(req.method as string)
        const url = new URL(req.url as string, 'http://localhost')
        expect(decodeURIComponent(url.pathname)).toBe(
          `/blobs/blocks/${alice}/${smallBlob.ref}`,
        )
        if (req.method === 'HEAD') {
          res.writeHead(200).end()
        } else {
          expect(url.searchParams.get('X-Amz-Signature')).toBeTruthy()
          res
            .writeHead(200, {
              'content-type': url.searchParams.get(
                'response-content-type',
              ) as string,
              'content-disposition': url.searchParams.get(
                'response-content-disposition',
              ) as string,
            })
            .end(smallFile)
        }
      })
      await once(s3.listen(0, '127.0.0.1'), 'listening')
      const { port } = s3.address() as AddressInfo
      await using creator = S3BlobStore.creator({
        bucket: 'blobs',
        endpoint: `http://127.0.0.1:${port}`,
        region: 'auto',
        forcePathStyle: true,
        credentials: { accessKeyId: 'key', secretAccessKey: 'secret' },
        // @NOTE Explicit, to override ~/.aws/config and AWS_* variables: the
        // SDK refuses a dual-stack or FIPS endpoint combined with a custom one
        useDualstackEndpoint: false,
        useFipsEndpoint: false,
        presignedDownloads: true,
      })
      using _blobstore = vi
        .spyOn(ctx.actorStore.resources, 'blobstore')
        .mockImplementation(creator)

      const url = new URL(
        `/xrpc/${com.atproto.sync.getBlob.$lxm}`,
        network.pds.url,
      )
      url.searchParams.set('did', alice)
      url.searchParams.set('cid', smallBlob.ref.toString())
      const redirect = await fetch(url, { redirect: 'manual' })
      expect(redirect.status).toBe(307)
      expect(redirect.headers.get('cache-control')).toBe('no-store')
      expect(redirect.headers.get('content-length')).not.toBe(
        String(smallFile.length),
      )
      expect(await redirect.text()).toBe('')
      expect(requests).toEqual(['HEAD'])
      const location = redirect.headers.get('location')
      assert(location)
      expect(new URL(location).searchParams.get('X-Amz-Expires')).toBe('60')

      const { body, headers } = await client.getBlob(
        alice,
        smallBlob.ref.toString(),
      )
      expect(uint8arrays.equals(smallFile, body)).toBeTruthy()
      expect(headers.get('content-type')).toBe('image/jpeg')
      expect(headers.get('content-disposition')).toBe(
        `attachment; filename="${smallBlob.ref}"`,
      )
      expect(requests).toEqual(['HEAD', 'HEAD', 'GET'])
    })

    it('streams through the PDS when presigned downloads are disabled', async ({
      network,
      sc,
      uploads,
    }) => {
      const ctx = network.pds.ctx
      const { alice } = sc.dids
      const { smallBlob, smallFile } = uploads
      const requests: string[] = []
      await using s3 = createServer((req, res) => {
        requests.push(req.method as string)
        res.writeHead(200).end(smallFile)
      })
      await once(s3.listen(0, '127.0.0.1'), 'listening')
      const { port } = s3.address() as AddressInfo
      await using creator = S3BlobStore.creator({
        bucket: 'blobs',
        endpoint: `http://127.0.0.1:${port}`,
        region: 'auto',
        forcePathStyle: true,
        credentials: { accessKeyId: 'key', secretAccessKey: 'secret' },
        useDualstackEndpoint: false,
        useFipsEndpoint: false,
        presignedDownloads: false,
      })
      using _blobstore = vi
        .spyOn(ctx.actorStore.resources, 'blobstore')
        .mockImplementation(creator)

      const url = new URL(
        `/xrpc/${com.atproto.sync.getBlob.$lxm}`,
        network.pds.url,
      )
      url.searchParams.set('did', alice)
      url.searchParams.set('cid', smallBlob.ref.toString())
      const res = await fetch(url, { redirect: 'manual' })
      expect(res.status).toBe(200)
      expect(res.headers.get('location')).toBeNull()
      expect(res.headers.get('content-disposition')).toBe(
        `attachment; filename="${smallBlob.ref}"`,
      )
      const body = new Uint8Array(await res.arrayBuffer())
      expect(uint8arrays.equals(smallFile, body)).toBeTruthy()
      expect(requests).toEqual(['GET'])
    })

    it('answers HEAD from blob metadata, without redirecting or reading the blobstore', async ({
      network,
      sc,
      uploads,
    }) => {
      const ctx = network.pds.ctx
      const { alice } = sc.dids
      const { smallBlob, smallFile } = uploads
      const getDownloadUrl = vi.fn<S3BlobStore['getDownloadUrl']>()
      const getStream = vi.fn<S3BlobStore['getStream']>()
      using _blobstore = vi
        .spyOn(ctx.actorStore.resources, 'blobstore')
        .mockImplementation((did) =>
          Object.assign(ctx.blobstore(did), { getDownloadUrl, getStream }),
        )

      const url = new URL(
        `/xrpc/${com.atproto.sync.getBlob.$lxm}`,
        network.pds.url,
      )
      url.searchParams.set('did', alice)
      url.searchParams.set('cid', smallBlob.ref.toString())
      const res = await fetch(url, { method: 'HEAD', redirect: 'manual' })
      expect(res.status).toBe(200)
      expect(res.headers.get('location')).toBeNull()
      expect(res.headers.get('content-length')).toBe(String(smallFile.length))
      expect(res.headers.get('content-type')).toBe('image/jpeg')
      expect(res.headers.get('content-disposition')).toBe(
        `attachment; filename="${smallBlob.ref}"`,
      )
      expect(getDownloadUrl).not.toHaveBeenCalled()
      expect(getStream).not.toHaveBeenCalled()
    })

    it('checks blob metadata before asking S3 for a URL', async ({
      network,
      sc,
      uploads,
    }) => {
      const ctx = network.pds.ctx
      const client = network.pds.getClient()
      const { bob } = sc.dids
      const getDownloadUrl = vi.fn<S3BlobStore['getDownloadUrl']>()
      using _blobstore = vi
        .spyOn(ctx.actorStore.resources, 'blobstore')
        .mockImplementation((did) =>
          Object.assign(ctx.blobstore(did), { getDownloadUrl }),
        )
      await expect(
        client.getBlob(bob, uploads.smallBlob.ref.toString()),
      ).rejects.toThrow('Blob not found')
      expect(getDownloadUrl).not.toHaveBeenCalled()
    })

    it('does not issue a URL for a taken-down blob', async ({
      network,
      sc,
      aliceDb,
      uploads,
    }) => {
      const ctx = network.pds.ctx
      const client = network.pds.getClient()
      const { alice } = sc.dids
      const cid = uploads.smallBlob.ref.toString()
      const getDownloadUrl = vi.fn<S3BlobStore['getDownloadUrl']>()
      using _blobstore = vi
        .spyOn(ctx.actorStore.resources, 'blobstore')
        .mockImplementation((did) =>
          Object.assign(ctx.blobstore(did), { getDownloadUrl }),
        )
      await aliceDb.db
        .updateTable('blob')
        .set({ takedownRef: 'test' })
        .where('cid', '=', cid)
        .execute()
      onTestFinished(async () => {
        await aliceDb.db
          .updateTable('blob')
          .set({ takedownRef: null })
          .where('cid', '=', cid)
          .execute()
      })
      await expect(client.getBlob(alice, cid)).rejects.toThrow('Blob not found')
      expect(getDownloadUrl).not.toHaveBeenCalled()
    })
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
    // @NOTE zeros sniff as no type, while random bytes sometimes sniff as one
    const file = new Uint8Array(20000)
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
