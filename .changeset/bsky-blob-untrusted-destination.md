---
'@atproto/bsky': patch
---

Report the requests the blob dispatcher sends to PDSes as sent to an untrusted destination (with `@atproto-labs/fetch-node`'s `untrustedDestinationInterceptor`, unless SSRF protection is disabled), so that the HTTP client duration metric reports their `server.address` as `_OTHER`.
