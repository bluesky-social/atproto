import { describe, expect, test } from 'vitest'
import { cidForCbor } from '@atproto/common'
import { BadPathError, ImageUriBuilder } from './uri.js'

const it = test.extend('cid', { scope: 'file' }, () => cidForCbor('test cid'))

describe('image uri builder', () => {
  const endpoint = 'https://example.com/img'
  const uriBuilder = new ImageUriBuilder(endpoint)
  const did = 'did:plc:xyz'

  it('generates paths.', ({ cid }) => {
    expect(
      ImageUriBuilder.getPath({ preset: 'banner', did, cid: cid.toString() }),
    ).toEqual(`/banner/plain/${did}/${cid.toString()}`)
    expect(
      ImageUriBuilder.getPath({
        preset: 'feed_thumbnail',
        did,
        cid: cid.toString(),
      }),
    ).toEqual(`/feed_thumbnail/plain/${did}/${cid.toString()}`)
  })

  it('generates uris.', ({ cid }) => {
    expect(uriBuilder.getPresetUri('banner', did, cid.toString())).toEqual(
      `https://example.com/img/banner/plain/${did}/${cid.toString()}`,
    )
    expect(
      uriBuilder.getPresetUri('feed_thumbnail', did, cid.toString()),
    ).toEqual(
      `https://example.com/img/feed_thumbnail/plain/${did}/${cid.toString()}`,
    )
  })

  it('parses options.', ({ cid }) => {
    expect(
      ImageUriBuilder.getOptions(`/banner/plain/${did}/${cid.toString()}@jpeg`),
    ).toEqual({
      did: 'did:plc:xyz',
      cid: cid.toString(),
      fit: 'cover',
      format: 'jpeg',
      height: 1000,
      min: true,
      preset: 'banner',
      width: 3000,
    })
    expect(
      ImageUriBuilder.getOptions(
        `/feed_thumbnail/plain/${did}/${cid.toString()}@jpeg`,
      ),
    ).toEqual({
      did: 'did:plc:xyz',
      cid: cid.toString(),
      fit: 'inside',
      format: 'jpeg',
      height: 2000,
      min: true,
      preset: 'feed_thumbnail',
      width: 2000,
    })
    expect(
      ImageUriBuilder.getOptions(
        `/feed_thumbnail/plain/${did}/${cid.toString()}`,
      ),
    ).toEqual({
      did: 'did:plc:xyz',
      cid: cid.toString(),
      fit: 'inside',
      format: 'webp',
      height: 2000,
      min: true,
      preset: 'feed_thumbnail',
      width: 2000,
    })
  })

  it('errors on bad url pattern.', () => {
    expect(tryGetOptions(`/a`)).toThrow(new BadPathError('Invalid path'))
    expect(tryGetOptions(`/banner/plain/${did}@jpeg`)).toThrow(
      new BadPathError('Invalid path'),
    )
  })

  it('errors on bad preset.', ({ cid }) => {
    expect(
      tryGetOptions(`/bad_banner/plain/${did}/${cid.toString()}@jpeg`),
    ).toThrow(new BadPathError('Invalid path: bad preset'))
  })

  it('errors on bad format.', ({ cid }) => {
    expect(tryGetOptions(`/banner/plain/${did}/${cid.toString()}@gif`)).toThrow(
      new BadPathError('Invalid path: bad format'),
    )
  })

  function tryGetOptions(path: string) {
    return () => ImageUriBuilder.getOptions(path)
  }
})
