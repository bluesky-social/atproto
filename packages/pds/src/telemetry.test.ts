import { describe, expect, it, vi } from 'vitest'
import {
  getHttpClientAddressAllowlist,
  getXrpcMetricsOptions,
} from './telemetry.js'

// Importing the telemetry module runs setup()
vi.mock('@atproto-labs/opentelemetry-node', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  setup: vi.fn(),
}))

describe(getXrpcMetricsOptions, () => {
  it('knows the proxies of the configured services', () => {
    expect(
      getXrpcMetricsOptions({
        PDS_BSKY_APP_VIEW_DID: 'did:web:api.bsky.app',
        PDS_MOD_SERVICE_DID: 'did:plc:mod',
        PDS_REPORT_SERVICE_DID: 'did:plc:mod',
        PDS_ENTRYWAY_DID: 'did:web:bsky.social',
        PDS_OTEL_XRPC_KNOWN_PROXIES: 'did:web:api.bsky.chat#bsky_chat, ',
      }),
    ).toEqual({
      knownProxies: new Set([
        'did:web:api.bsky.chat#bsky_chat',
        'did:web:api.bsky.app#bsky_appview',
        'did:plc:mod#atproto_labeler',
      ]),
    })
  })
})

describe(getHttpClientAddressAllowlist, () => {
  it('allows the hosts of the configured services', () => {
    const env: NodeJS.ProcessEnv = {
      PDS_BSKY_APP_VIEW_URL: 'https://api.pop1.bsky.app',
      PDS_MOD_SERVICE_URL: 'https://mod.bsky.app',
      PDS_ENTRYWAY_URL: 'https://bsky.social',
      PDS_ENTRYWAY_API_URL: 'http://127.0.0.1:4443',
      PDS_DID_PLC_URL: 'https://plc.example.com',
      PDS_BLOBSTORE_S3_BUCKET: 'blobs',
      PDS_BLOBSTORE_S3_ENDPOINT: 'https://account.r2.cloudflarestorage.com',
      PDS_CRAWLERS: 'https://bsky.network,not a url',
      PDS_OTEL_CLIENT_ADDRESS_ALLOWLIST: '.bsky.app,.svc.cluster.local',
    }

    expect(getHttpClientAddressAllowlist(env)).toEqual(
      new Set([
        '.bsky.app',
        '.svc.cluster.local',
        'api.pop1.bsky.app',
        'mod.bsky.app',
        'bsky.social',
        '127.0.0.1',
        'plc.example.com',
        'bsky.network',
        'account.r2.cloudflarestorage.com',
        '.account.r2.cloudflarestorage.com',
      ]),
    )
  })

  it('allows the services the PDS uses by default', () => {
    expect(getHttpClientAddressAllowlist({})).toEqual(
      new Set(['plc.directory']),
    )
  })

  it('allows AWS when an S3 bucket has no endpoint', () => {
    expect(
      getHttpClientAddressAllowlist({ PDS_BLOBSTORE_S3_BUCKET: 'blobs' }),
    ).toEqual(new Set(['plc.directory', '.amazonaws.com']))
  })
})
