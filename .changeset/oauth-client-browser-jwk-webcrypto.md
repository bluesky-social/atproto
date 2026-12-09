---
'@atproto/oauth-client-browser': minor
---

Port to the reworked `@atproto/jwk-webcrypto`.

**Breaking:** the package re-exports `@atproto/jwk-webcrypto`, whose names change. `WebcryptoKey` is now abstract, with no public constructor and no `generate`, `fromKeypair`, `fromJWK` or other `JoseKey` statics. New: `WebcryptoKeyPairKey`, `importKey`, `importPublicJwk`, `generateKey`, `getSupportedAlgorithms`, `jwkPlatform`, and the types `WebcryptoKeyInput`, `ImportKeyOptions` and `GenerateKeyOptions`. `WebcryptoKey.generate(algs)` → `generateKey(algs, { kid })`; `WebcryptoKey.fromKeypair(pair, kid)` and `new WebcryptoKey(jwk, pair)` → `await importKey(pair, { kid })`.

**DPoP keys:** the runtime reports `getSupportedAlgorithms()`: never ES256K, and ML-DSA only where `SubtleCrypto.supports()` reports it and the app lists it in `dpopAlgorithms`. It creates one non-extractable key pair from the ordered candidates, with a random UUID `kid`. New keys default to ES256; they used to prefer ES256K, which WebCrypto lacks. The IndexedDB rows (`{ keyId, keyPair }`) are unchanged, and existing rows still load.

**Downgrading:** clear sessions first if any DPoP key is ML-DSA or Ed25519: earlier releases reject WebCrypto Ed25519 pairs (whose export carries `alg: 'Ed25519'`) and ML-DSA pairs, so those sessions get stuck.
