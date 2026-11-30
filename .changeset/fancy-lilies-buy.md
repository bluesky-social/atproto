---
"@atproto-labs/identity-resolver": patch
---

Add `resolveFromDids()` method to `AtprotoIdentityResolver`, resolving several DIDs (deduplicated, a few at a time) into a `Map<AtprotoDid, IdentityInfo>`. By default it rejects with an `IdentityResolverError` if any DID fails to resolve; pass an `onError(did, err)` callback to skip failed DIDs instead.
