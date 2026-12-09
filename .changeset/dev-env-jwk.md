---
'@atproto/dev-env': minor
---

**Breaking:** `TestPds#jwtSecretKey()` returns a `JwsKey`, and the `KeyObject` type export is replaced by `JwsKey`. `JWT_SECRET` is now at least 32 bytes long (`'dev-env-jwt-secret-of-at-least-32-bytes'`), so a token minted with the old `'jwt-secret'` no longer verifies.
