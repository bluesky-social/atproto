---
'@atproto/oauth-client-expo': minor
---

Port to the reworked `@atproto/jwk`.

- The re-exports of `@atproto/oauth-client` change (see its changelog).
- The runtime reports `getSupportedAlgorithms()` as `['ES256']`: `authorize` throws `DpopKeyUnsatisfiableError` before creating a key when the server or the app's `dpopAlgorithms` excludes ES256 (this was a `TypeError` from key generation).
- Native JWKs must be canonical: a stored native JWK that fails `jwkSchema` fails to load with `JwkError`, and the session getter deletes that session (`TokenInvalidError`).
- DPoP proofs now carry the key's `kid` in their header, as browser proofs already do.
- The internal `ExpoKey` drops `verifyJwt` and follows the shared key contract: a public key, a key whose `key_ops` lack `sign`, an algorithm the key cannot use, a header `kid` other than the key's or a private embedded `jwk` (checked on the header as serialized, after `toJSON()`) throw `JwkError`, so a session whose stored DPoP JWK lost its private member is deleted (`TokenInvalidError`) instead of failing every request; an `exp`, `iat` or `nbf` outside 0 ≤ v < 253402300800 and native signing failures throw `JwtCreateError`; key generation throws `JwkUnsupportedError` or `JwkError`. Thumbprints use `@atproto/jwk`'s `computeJwkThumbprint` with the native SHA-256.
- Downgrading: clear sessions first if any DPoP key is ML-DSA, or Ed25519 when downgrading below the release in which alg-less Ed25519 keys gained `EdDSA` support.
