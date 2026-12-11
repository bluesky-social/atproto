import { afterEach, describe, expect, it, test, vi } from 'vitest'
import { ServerConfig } from './config.js'

describe(ServerConfig, () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('reads the Atmosphere Explore service URL from BSKY_ATMOSPHERE_EXPLORE_TAB_SERVICE', () => {
    const service = 'https://cms.bsky.app/atmosphere-explore-tab'
    vi.stubEnv('BSKY_ATMOSPHERE_EXPLORE_TAB_SERVICE', service)
    vi.stubEnv('BSKY_BSYNC_URL', 'http://localhost:3000')
    vi.stubEnv('MOD_SERVICE_DID', 'did:plc:labeler')
    expect(
      ServerConfig.readEnv({ dataplaneUrls: ['http://localhost:3001'] })
        .atmosphereExploreTabService,
    ).toBe(service)
  })

  describe('blobRedirectDownstreamHostnames', () => {
    const readEnv = (value?: string) => {
      vi.stubEnv('BSKY_BSYNC_URL', 'http://localhost:3000')
      vi.stubEnv('MOD_SERVICE_DID', 'did:plc:labeler')
      if (value !== undefined) {
        vi.stubEnv('BSKY_BLOB_REDIRECT_DOWNSTREAM_HOSTNAMES', value)
      }
      return ServerConfig.readEnv({ dataplaneUrls: ['http://localhost:3001'] })
    }

    test.each([
      { note: 'unset', value: undefined, expected: [] },
      { note: 'empty', value: '', expected: [] },
      {
        note: 'a list of hostnames and subdomain patterns',
        value: 'pds.example.com, .host.example.com,',
        expected: ['pds.example.com', '.host.example.com'],
      },
      {
        note: 'mixed case hostnames',
        value: 'PDS.Example.com',
        expected: ['pds.example.com'],
      },
    ])('reads $note', ({ value, expected }) => {
      expect(readEnv(value).blobRedirectDownstreamHostnames).toEqual(expected)
    })

    test.each([
      { note: 'a URL', value: 'https://pds.example.com' },
      { note: 'a hostname with a port', value: 'pds.example.com:443' },
      { note: 'a lone dot', value: '.' },
      { note: 'a wildcard', value: '*.example.com' },
    ])('rejects $note', ({ value }) => {
      expect(() => readEnv(value)).toThrow(
        'invalid hostname in BSKY_BLOB_REDIRECT_DOWNSTREAM_HOSTNAMES',
      )
    })
  })
})
