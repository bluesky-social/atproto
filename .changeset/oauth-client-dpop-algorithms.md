---
'@atproto/oauth-client': minor
---

Port to the reworked `@atproto/jwk`, with configurable DPoP algorithms and a declared client-authentication algorithm.

**DPoP keys:**

- New `dpopAlgorithms` option: the algorithms allowed for new DPoP keys, in the app's order. The default is the short asymmetric session algorithms: ES256, Ed25519, EdDSA, ES384, ES512, ES256K, PS256, PS384, PS512, RS256, RS384, RS512. ML-DSA is used only when listed, e.g. `['ML-DSA-44', 'ES256']`. The constructor throws a `TypeError` for an unknown or symmetric algorithm, or an empty list. New `OAuthClient#dpopAlgorithms` field.
- New optional `RuntimeImplementation.getSupportedAlgorithms()`. `createKey` now receives the ordered candidates (`JwsAlgorithm[]`: `dpopAlgorithms` ∩ the supported algorithms ∩ the server's list, never empty), and is called once per key: this fixes key generation looping over the server's whole list.
- New DPoP keys default to ES256; they used to prefer ES256K.
- New `DpopKeyUnsatisfiableError`. `authorize` throws it before creating a key when no algorithm fits, e.g. an ML-DSA-only server, or ML-DSA-only `dpopAlgorithms` on Node.js 22. A stored DPoP key that matches none of the server's algorithms now ends the session (the session getter and `restore` delete it). `isExpectedSessionError` includes it. Its messages quote the algorithm lists, escaping non-printable characters from server metadata.
- A DPoP key usable with several algorithms signs with the session order among the algorithms the server lists; it used to follow the server's order. A symmetric algorithm is never used. An alg-less Ed25519 key signs `Ed25519` when the server lists it, else `EdDSA`. ML-DSA (`AKP`) DPoP keys are supported.

**Client authentication (`private_key_jwt`):** assertions are signed only with the declared `token_endpoint_auth_signing_alg`, with the header `typ: 'client-authentication+jwt'`, and construction throws when no active signing key with a `kid` supports the declared algorithm. This changes the algorithm or key of:

- (a) a client declaring RS256 with EC keys only (now fails at construction);
- (b) an alg-less RSA key with RS256 declared, which used to sign PS256;
- (c) a client whose first key with a `kid` is not of the declared algorithm, e.g. ES256K before ES256;
- (d) older clients switching to EdDSA keys;
- (e) a session whose persisted key no longer supports the declared algorithm, or whose server dropped it: it now raises `AuthMethodUnsatisfiableError`, which deletes the session;
- (f) apps deriving the declared algorithm from `keyset.findPrivateKey()`: declare it explicitly.

Any client whose signing algorithm changes loses its live sessions at refresh.

**Other:**

- A `JwkError` in the session getter, e.g. a stored DPoP JWK that no longer passes `jwkSchema` or is unsupported on this platform, now deletes the session (reported as a `TokenInvalidError` with the `JwkError` as `cause`). A `JwtCreateError` keeps it.
- `Key#toJSON()` and `JSON.stringify(key)` give the public JWK: session and state stores must persist `key.privateJwk`.
- `Runtime#calculateJwkThumbprint` (never called) is removed, and so is the `multiformats` dependency.
- Downgrading: clear sessions first if any DPoP key is ML-DSA, or Ed25519 when downgrading below the release in which alg-less Ed25519 keys gained `EdDSA` support: older releases cannot use them, and their sessions get stuck or are deleted.
