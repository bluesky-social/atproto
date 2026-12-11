import { describe, expect, test } from 'vitest'
import { XrpcMetricsRecorder } from './metrics.js'

describe('XrpcMetricsRecorder.getKnownProxy', () => {
  const APPVIEW = 'did:web:api.bsky.app#bsky_appview'

  describe('with known proxies', () => {
    const metrics = new XrpcMetricsRecorder({ knownProxies: [APPVIEW] })

    test.each([
      {
        note: 'no header (not proxied)',
        header: undefined,
        expected: undefined,
      },
      { note: 'empty header (not proxied)', header: '', expected: undefined },
      { note: 'known proxy', header: APPVIEW, expected: APPVIEW },
      {
        note: 'known DID, unknown service id',
        header: 'did:web:api.bsky.app#made_up',
        expected: 'unknown',
      },
      {
        note: 'unknown DID, known service id',
        header: 'did:web:feeds.example.com#bsky_appview',
        expected: 'unknown',
      },
      {
        note: 'no service id',
        header: 'did:web:api.bsky.app',
        expected: 'unknown',
      },
      {
        note: 'repeated header',
        header: [APPVIEW, APPVIEW],
        expected: 'unknown',
      },
    ])('$note', ({ header, expected }) => {
      expect(metrics.getKnownProxy(header)).toBe(expected)
    })
  })

  test('without known proxies, every proxy is unknown', () => {
    const metrics = new XrpcMetricsRecorder({})
    expect(metrics.getKnownProxy('did:web:api.bsky.app#bsky_appview')).toBe(
      'unknown',
    )
  })
})
