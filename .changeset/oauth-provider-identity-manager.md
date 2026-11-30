---
'@atproto/oauth-provider': patch
---

Add `OAuthProvider#identityResolver`, an `AtprotoIdentityResolver` that shares the DID resolver (and its cache) and the handle resolver used for account resolution.
