---
'@atproto/oauth-client-node': minor
---

Use `@atproto/jwk-node` instead of `@atproto/jwk-jose` and `@atproto/jwk-webcrypto`.

**Breaking:**

- The package re-exports `importKey` (synchronous), `generateKey`, `getSupportedAlgorithms` and the types `NodeKeyInput` and `ImportKeyOptions` from `@atproto/jwk-node`, and no longer re-exports `@atproto/jwk-jose` or `@atproto/jwk-webcrypto`: `JoseKey`, `WebcryptoKey` and jose's `GenerateKeyPairOptions`, `GenerateKeyPairResult` and `KeyLike` types are gone.
  - `await JoseKey.fromImportable(x, 'key1')` → `importKey(x, { kid: 'key1' })` (no `await`), for a JWK, its JSON, a PKCS#8/SPKI/SEC1 PEM or a `KeyObject`. PKCS#1 (`RSA PRIVATE KEY`) and encrypted PEMs throw `JwkError`.
  - `await JoseKey.generate(['ES256'], 'key1')` → `await generateKey(['ES256'], { kid: 'key1' })`.
  - `JoseKey.fromKeyLike(keyObject, kid, alg)` → `importKey(keyObject, { kid, alg })`.
  - Persist `key.privateJwk`: `JSON.stringify(key)` gives the public JWK.
- Keyset keys and stored DPoP JWKs must be canonical, and RSA keys must have 2048 to 4096 bits with e = 65537; otherwise they throw `JwkError` at load, and a stored DPoP key that fails deletes its session (`TokenInvalidError`). A stored `dpopJwk` must be JSON data (a JWK, or JWK JSON or PEM text).
- Client authentication follows the declared `token_endpoint_auth_signing_alg` (see `@atproto/oauth-client`, cases (a) to (f)). The README now declares `token_endpoint_auth_signing_alg: 'ES256'`; it used to show `'RS256'` with keys of any type, where an alg-less RSA key signed PS256. Any client whose signing algorithm changes loses its live sessions at refresh.

**Other:**

- New DPoP keys come from `@atproto/jwk-node` and default to ES256 (they were ES256K). The default runtime reports `getSupportedAlgorithms`, so ML-DSA is never a candidate on Node.js 22, and is used only when listed in `dpopAlgorithms`. New stored DPoP JWKs carry `alg` (EC, RSA, ML-DSA), except Ed25519 ones, and no `kid`.
- Stored DPoP JWKs written by earlier releases keep loading, with unchanged thumbprints: bare `{ kty, crv, x, y, d }` secp256k1 and P-256 keys, alg-less RSA keys, alg-less Ed25519 keys (which sign `Ed25519` when the server lists it, else `EdDSA`), and keys with a legacy `use: 'sig'`, now read as `key_ops: ['sign']` with one process warning (code `ATPROTO_JWK_PRIVATE_USE`) instead of a `console.warn` per load.
- Loaded DPoP keys are cached process-wide (up to 1024 keys, least recently used first out), so restoring a session no longer imports its key on every request.
- Downgrading: clear sessions first if any DPoP key is ML-DSA, or Ed25519 when downgrading below the release in which alg-less Ed25519 keys gained `EdDSA` support.
