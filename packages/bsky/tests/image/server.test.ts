import { Readable } from 'node:stream'
import { describe, expect, vi } from 'vitest'
import { cidForCbor, wait } from '@atproto/common'
import { getInfo } from '../../src/image/sharp.js'
import { ImageUriBuilder } from '../../src/image/uri.js'
import { postsTest } from '../_fixtures.js'

const it = postsTest

describe('image processing server', () => {
  it('processes image from blob resolver.', async ({ network, sc }) => {
    const fileDid = sc.dids.carol
    const fileCid = sc.posts[fileDid][0].images[0].image.ref
    const res = await fetch(
      new URL(
        `/img${ImageUriBuilder.getPath({
          preset: 'feed_fullsize',
          did: fileDid,
          cid: fileCid.toString(),
        })}`,
        network.bsky.url,
      ),
    )

    const bytes = new Uint8Array(await res.arrayBuffer())
    const info = await getInfo(Readable.from([bytes]))

    expect(info).toEqual({
      height: 580,
      width: 1000,
      mime: 'image/webp',
      size: 46594,
    })
    expect(Object.fromEntries(res.headers)).toEqual(
      expect.objectContaining({
        'content-type': 'image/webp',
        'cache-control': 'public, max-age=31536000',
        'content-length': '46594',
      }),
    )
  })

  it('caches results.', async ({ network, sc }) => {
    const fileDid = sc.dids.carol
    const fileCid = sc.posts[fileDid][0].images[0].image.ref
    const path = ImageUriBuilder.getPath({
      preset: 'avatar',
      did: fileDid,
      cid: fileCid.toString(),
    })
    const url = new URL(`/img${path}`, network.bsky.url)

    const res1 = await fetch(url)
    expect(res1.headers.get('x-cache')).toEqual('miss')
    const bytes1 = new Uint8Array(await res1.arrayBuffer())
    // The cache entry is written alongside the response, and can land after it
    await wait(5) // usually enough for it to land, sparing a miss
    const bytes2 = await vi.waitFor(
      async () => {
        const res2 = await fetch(url)
        const bytes = new Uint8Array(await res2.arrayBuffer())
        expect(res2.headers.get('x-cache')).toEqual('hit')
        return bytes
      },
      { timeout: 10_000 },
    )
    const res3 = await fetch(url)
    expect(res3.headers.get('x-cache')).toEqual('hit')
    const bytes3 = new Uint8Array(await res3.arrayBuffer())
    expect(Buffer.compare(bytes1, bytes2)).toEqual(0)
    expect(Buffer.compare(bytes1, bytes3)).toEqual(0)
  })

  it('errors on missing file.', async ({ network, sc }) => {
    const fileDid = sc.dids.carol
    const missingCid = await cidForCbor('missing-file')

    const path = ImageUriBuilder.getPath({
      preset: 'feed_fullsize',
      did: fileDid,
      cid: missingCid.toString(),
    })

    const url = new URL(`/img${path}`, network.bsky.url)

    const res = await fetch(url)
    expect(res.status).toEqual(404)
    await expect(res.json()).resolves.toMatchObject({
      message: 'Blob not found',
    })
  })
})
