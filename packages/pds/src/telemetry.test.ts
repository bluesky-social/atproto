import { describe, expect, it, vi } from 'vitest'
import { getKnownProxies } from './telemetry.js'

// Importing the telemetry module runs setup()
vi.mock('@atproto-labs/opentelemetry-node', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  setup: vi.fn(),
}))

describe(getKnownProxies, () => {
  it('knows the proxies of the configured services', () => {
    expect(
      new Set(
        getKnownProxies({
          PDS_BSKY_APP_VIEW_DID: 'did:web:api.bsky.app',
          PDS_BSKY_CHAT_DID: 'did:web:chat.example',
          PDS_MOD_SERVICE_DID: 'did:plc:mod',
          PDS_REPORT_SERVICE_DID: 'did:plc:mod',
          PDS_ENTRYWAY_DID: 'did:web:bsky.social',
          PDS_OTEL_XRPC_KNOWN_PROXIES: 'did:web:api.bsky.chat#bsky_chat, ',
        }),
      ),
    ).toEqual(
      new Set([
        'did:web:api.bsky.chat#bsky_chat',
        'did:web:api.bsky.app#bsky_appview',
        'did:web:chat.example#bsky_chat',
        'did:plc:mod#atproto_labeler',
      ]),
    )
  })
})
