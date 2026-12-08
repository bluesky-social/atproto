import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { describe, expect, test, vi } from 'vitest'
import { streamToNodeBuffer } from '@atproto/common'
import { BlobNotFoundError } from '@atproto/repo'
import { BlobDiskCache } from './server.js'

const it = test
  // A cache in a temp dir of its own
  .extend('dir', async ({}, { onCleanup }) => {
    const dir = await mkdtemp(join(tmpdir(), 'bsky-blob-cache-'))
    onCleanup(() => rm(dir, { recursive: true, force: true }))
    return dir
  })
  .extend('cache', ({ dir }) => new BlobDiskCache(dir))

const notFound = (err: unknown) => err instanceof BlobNotFoundError

// Resolves once the only file in the cache dir holds `size` bytes
async function written(dir: string, size: number) {
  await vi.waitFor(async () => {
    const [name, ...rest] = await readdir(dir)
    expect(rest).toEqual([])
    expect((await stat(join(dir, name))).size).toBe(size)
  })
}

describe(BlobDiskCache, () => {
  it('serves an entry only once it is completely written', async ({
    dir,
    cache,
  }) => {
    const stream = new PassThrough()
    const put = cache.put('key', stream)

    stream.write('abc')
    await written(dir, 3)
    await expect(cache.get('key')).rejects.toSatisfy(notFound)

    stream.end('def')
    await put
    const entry = await cache.get('key')
    expect(entry.size).toBe(6)
    expect((await streamToNodeBuffer(entry)).toString()).toBe('abcdef')
  })

  it('discards an entry whose stream fails', async ({ dir, cache }) => {
    const stream = new PassThrough()
    const put = cache.put('key', stream)

    stream.write('abc')
    await written(dir, 3)
    stream.destroy(new Error('upstream failed'))

    await expect(put).rejects.toThrow('upstream failed')
    await expect(cache.get('key')).rejects.toSatisfy(notFound)
    expect(await readdir(dir)).toEqual([])
  })
})
