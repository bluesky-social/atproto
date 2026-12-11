---
'@atproto/jwk': minor
'@atproto/oauth-client': minor
'@atproto/oauth-client-browser': minor
'@atproto/oauth-client-expo': minor
'@atproto/oauth-client-node': minor
'@atproto/oauth-provider': minor
---

**Breaking:**

- `Key#isActive()` is removed: `Key#matches()` now also rejects a revoked key (unless `allowRevoked`) and a key outside its `"nbf"` / `"exp"` window. The `ActivityCheckOptions` and `FindKeyOptions` types are removed in favor of `KeyMatchOptions`.
- The `clockTolerance` of key matching is now in seconds, as in `VerifyOptions` and jose (it was in milliseconds).

Fix `Keyset#verifyJwt()` applying its `clockTolerance` in seconds to the JWT, but in milliseconds to the keys' `"nbf"` / `"exp"`.
