---
"@atproto/bsky": patch
---

Drop the XRPC server metrics of `@atproto-labs/opentelemetry-node`, which don't track the AppView's HTTP/2 calls to its backends.
