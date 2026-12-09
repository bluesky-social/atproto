import { describe, expect, test } from 'vitest'
import { XrpcServerMetrics } from './xrpc-server-metrics.js'

describe('XrpcServerMetrics.classifyService', () => {
  const APPVIEW = 'did:web:api.bsky.app'

  describe('with service DIDs', () => {
    const metrics = new XrpcServerMetrics({ serviceDids: [APPVIEW] })

    test.each([
      { note: 'no header', header: undefined, expected: 'default' },
      { note: 'empty header', header: '', expected: 'default' },
      {
        note: 'allowlisted DID, known id',
        header: `${APPVIEW}#bsky_appview`,
        expected: 'appview',
      },
      {
        note: 'allowlisted DID, unknown id',
        header: `${APPVIEW}#made_up`,
        expected: 'other',
      },
      {
        note: 'third-party DID, known id',
        header: 'did:web:feeds.example.com#bsky_fg',
        expected: 'other',
      },
      { note: 'no service id', header: APPVIEW, expected: 'other' },
      { note: 'no DID', header: '#bsky_appview', expected: 'other' },
      {
        note: 'repeated header',
        header: [`${APPVIEW}#bsky_appview`, `${APPVIEW}#bsky_appview`],
        expected: 'other',
      },
    ])('$note', ({ header, expected }) => {
      expect(metrics.classifyService({ 'atproto-proxy': header })).toBe(
        expected,
      )
    })
  })

  test('without service DIDs, any DID is mapped', () => {
    const metrics = new XrpcServerMetrics({})
    expect(
      metrics.classifyService({
        'atproto-proxy': 'did:web:feeds.example.com#bsky_fg',
      }),
    ).toBe('feedgen')
  })

  test('with service ids, they replace the default ones', () => {
    const metrics = new XrpcServerMetrics({ serviceIds: { my_id: 'mine' } })
    expect(
      metrics.classifyService({ 'atproto-proxy': 'did:web:x.test#my_id' }),
    ).toBe('mine')
    expect(
      metrics.classifyService({
        'atproto-proxy': 'did:web:x.test#bsky_appview',
      }),
    ).toBe('other')
  })
})
