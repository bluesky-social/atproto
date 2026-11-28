---
'@atproto-labs/fetch-node': patch
'@atproto-labs/opentelemetry-node': patch
'@atproto/aws': patch
'@atproto/bsky': patch
'@atproto/bsync': patch
'@atproto/common': patch
'@atproto/dev-env': patch
'@atproto/identity': patch
'@atproto/lex-client': patch
'@atproto/lex-password-session': patch
'@atproto/lex-rpc': patch
'@atproto/oauth-provider': patch
'@atproto/ozone': patch
'@atproto/pds': patch
'@atproto/sync': patch
'@atproto/syntax': patch
'@atproto/ws-client': patch
'@atproto/xrpc-server': patch
---

Make server and socket waits in tests reject instead of hanging, and move a few tests to the package whose behavior they check
