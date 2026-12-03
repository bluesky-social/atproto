---
'@atproto/bsky': patch
'@atproto/bsync': patch
'@atproto/identity': patch
'@atproto-labs/opentelemetry-node': patch
'@atproto/lex-server': patch
'@atproto/oauth-provider': patch
'@atproto/ozone': patch
'@atproto/pds': patch
'@atproto/tap': patch
'@atproto/xrpc-server': patch
---

Undo test setup through the cleanup its `beforeAll` hook returns instead of a separate `afterAll`
