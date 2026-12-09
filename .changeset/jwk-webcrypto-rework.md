---
'@atproto/jwk-webcrypto': minor
---

Rework `@atproto/jwk-webcrypto` as the WebCrypto backend of the reworked `@atproto/jwk`, without `@atproto/jwk-jose` or jose.

**Breaking:**

- `WebcryptoKey` is abstract (it extended `JoseKey`), and its statics (`generate`, `fromKeypair`, `fromJWK`, `fromImportable`, …) and public constructor are removed. A key backed by a `CryptoKeyPair` is a `WebcryptoKeyPairKey`, which has no public constructor either. Use the new functions:
  - `WebcryptoKey.generate(algs)` → `generateKey(algs, { kid, extractable? })` (`extractable` defaults to `false`);
  - `WebcryptoKey.fromKeypair(pair, kid)` and `new WebcryptoKey(jwk, pair)` → `await importKey(pair, { kid })`;
  - `WebcryptoKey.fromJWK(jwk, kid)` → `await importKey(jwk, { kid })`.
- Importing an `oct` JWK shorter than its hash (32, 48 and 64 bytes for HS256, HS384 and HS512) throws `JwkError`, with no opt-out.
- Importing a private asymmetric JWK runs one sign/verify consistency check, and a private JWK with a legacy `use` is rejected (`JwkError`).
- Importing a `CryptoKeyPair` runs the same check: a pair whose private key does not match its public key (e.g. a corrupted IndexedDB record) throws `JwkError`.
- Failures throw `@atproto/jwk`'s errors: `JwkError` for imports and generation (`JwkUnsupportedError` when the runtime lacks the algorithm), `JwtCreateError` when signing fails, a `JwtVerifyError` for an invalid token.

**New:** `importKey`, `importPublicJwk`, `generateKey`, `getSupportedAlgorithms` and `jwkPlatform`, and the types `WebcryptoKeyInput`, `ImportKeyOptions` and `GenerateKeyOptions`. Key pairs stored in IndexedDB by earlier releases (or by jose's `generateKeyPair`) load with `importKey(pair, { kid })`. `getSupportedAlgorithms()` reads `SubtleCrypto.supports()` where available (on Node.js 24.23 and 26.14: every algorithm but ES256K, ML-DSA included) and otherwise assumes the HS\*, RS\*, PS\*, ES256/384/512, Ed25519 and EdDSA algorithms; it never reports ES256K, and reports nothing without `crypto.subtle`. Ed25519 key pairs are alg-less and sign as both `Ed25519` and `EdDSA`.
