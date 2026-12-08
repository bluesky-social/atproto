---
'@atproto/jwk': minor
'@atproto/jwk-jose': minor
'@atproto/jwk-webcrypto': minor
'@atproto/oauth-client': minor
'@atproto/oauth-client-browser': minor
'@atproto/oauth-client-expo': minor
'@atproto/oauth-client-node': minor
'@atproto/oauth-provider': minor
---

**Breaking:**

- `Key`, `Keyset`, `JoseKey` and `WebcryptoKey` are no longer generic: a key's `jwk` is a `Jwk`, and a keyset holds `Key`s.
- The `Key` constructor validates its JWK with `jwkSchema` (once copied as JSON), and throws a `ValidationError` if it is not valid. `Key#jwk` is that validated copy, deeply frozen: unknown and `undefined` members are dropped, and `toJSON()` applies. `Key#publicJwk` (and so every key of `Keyset#publicJwks`) is deeply frozen too.
