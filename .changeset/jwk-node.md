---
'@atproto/jwk-node': minor
---

New package: the `node:crypto` backend of `@atproto/jwk`, replacing `@atproto/jwk-jose` on Node.js. It uses no WebCrypto: HMAC, digests and key imports are synchronous, and costly operations run on the libuv threadpool.

- `importKey(input, { kid?, alg?, allowShortSecret? })`, synchronous: a JWK or its JSON, a PEM key (PKCS#8, SPKI, SEC1), a `KeyObject`, or a raw `{ format: 'raw-secret', key, alg }`, `{ format: 'secp256k1-public', key }` or `{ format: 'secp256k1-private', key }`. PKCS#1 (`RSA PRIVATE KEY`) and encrypted PEMs, certificates and bad JSON throw `JwkError`. Private keys are checked for consistency at import: private RSA keys by one sign/verify (about 1 ms, so cache keys that would otherwise be imported per request).
- `importPublicJwk(jwk, { alg? })`, synchronous, rejects any JWK holding a private member.
- `generateKey(algs, { kid? })` takes the first algorithm of `algs` this runtime supports, and binds the key to it (`alg`), except Ed25519: an `Ed25519` or `EdDSA` request gives an alg-less key usable as both. For example, an RSA key from `generateKey(['RS256'])` signs RS256 only. RSA keys have 2048 bits.
- `getSupportedAlgorithms()`: all 18 algorithms of `@atproto/jwk` on Node.js ≥ 24.7, all but ML-DSA on Node.js 22. EC and Ed25519 algorithms only where `node:crypto` can generate, sign and verify with their key type (ES256K is absent on Bun, Electron and FIPS builds, Ed25519 with some FIPS providers), probed once per key type on the first call.
- `digest`, `jwkPlatform` (for `verifyJwtWithEmbeddedJwk` and `verifyJwtWithJwks`) and `createSecp256k1PublicKey`.
- HMAC secrets must be at least as long as their hash (RFC 7518 §3.2); `allowShortSecret: true` accepts a shorter secret bound to one HS algorithm, for legacy secrets only.
- A private JWK with a legacy `use: 'sig'` is read as `key_ops: ['sign']`, with one process warning (code `ATPROTO_JWK_PRIVATE_USE`) per process.

`@atproto/jwk-jose` is removed and no longer published: use `@atproto/jwk-node` on Node.js, or `@atproto/jwk-webcrypto` in browsers and other runtimes with `crypto.subtle`.

Migrating from `@atproto/jwk-jose` (and `@atproto/jwk-webcrypto` 0.3):

| Before                                               | After                                                             |
| ---------------------------------------------------- | ----------------------------------------------------------------- |
| `JoseKey.fromJWK(jwk, kid?)`                         | `importKey(jwk, { kid })`                                         |
| `JoseKey.fromImportable(pemOrJwk, kid?)`             | `importKey(pemOrJwk, { kid })`                                    |
| `JoseKey.fromKeyLike(keyObject, kid?, alg?)`         | `importKey(keyObject, { kid, alg })`                              |
| `JoseKey.fromKeyLike(randomBytes(32), kid, 'HS256')` | `importKey({ format: 'raw-secret', key, alg: 'HS256' }, { kid })` |
| `JoseKey.generate(algs, kid?)`                       | `await generateKey(algs, { kid })`                                |
| `WebcryptoKey.generate(algs)` (browser)              | `generateKey(algs, { extractable: false, kid })` (jwk-webcrypto)  |
| `WebcryptoKey.fromKeypair(pair, kid)`                | `importKey(pair, { kid })` (jwk-webcrypto)                        |
| `new WebcryptoKey(jwk, cryptoKeyPair)`               | `importKey(cryptoKeyPair, { kid })` (jwk-webcrypto)               |

`importKey` is synchronous in `@atproto/jwk-node` and asynchronous in `@atproto/jwk-webcrypto`. Persist `key.privateJwk`: `JSON.stringify(key)` gives the public JWK.
