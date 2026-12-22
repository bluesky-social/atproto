---
'@atproto/oauth-resolver': patch
---

The metadata resolvers request their metadata with `redirect: 'error'`, so that a redirect makes the request fail, rather than answer with an unexpected status.
