import pkg from '@atproto/bsky/package.json' with { type: 'json' }
import { setup } from '@atproto-labs/opentelemetry-node'

await setup(() => ({
  name: pkg.name,
  version: pkg.version,
  // @NOTE The AppView calls its backends (dataplane, bsync, ...) over HTTP/2,
  // which the XRPC server metrics don't track: their self time would include
  // the time waiting for them.
  xrpcMetrics: false,
}))
