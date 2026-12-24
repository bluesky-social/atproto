---
"@atproto/api": patch
---

`Agent` no longer adds its instance-wide `atproto-proxy` and `atproto-accept-labelers` headers to `com.atproto.sync.getBlob` requests, as in `@atproto/lex-client`. Headers set on the call are still sent.
