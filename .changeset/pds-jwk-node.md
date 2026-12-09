---
'@atproto/pds': minor
---

Move from jose and `@noble/curves` to `@atproto/jwk` and `@atproto/jwk-node`.

**Breaking (API):** `createSecretKeyObject`, `createPublicKeyObject` and `type KeyObject` are replaced by `createJwtSecretKey(secret, { allowShortSecret? })` and `createEntrywayJwtPublicKey(hex)`, which return a `JwsKey` (exported as a type). `AuthVerifierOpts.jwtKey` and `AccountManager.jwtKey` are `JwsKey`s, and `VerifyBearerJwtOptions` takes `ignoreExpiration` in place of jose's `clockTolerance`.

**`PDS_JWT_SECRET`:** a secret shorter than 32 bytes logs a warning at startup, and will be refused by a future release (replace it with at least 32 random bytes, e.g. `openssl rand -hex 32`). The key bytes are unchanged (the UTF-8 encoding of the secret), so existing tokens keep verifying. `example.env` now shows a placeholder of at least 32 bytes.

**Error mapping:**

- Faults in the PDS's own keys or platform while verifying legacy session tokens and OAuth access tokens are 500 errors (they were 400/401).
- In client-attestation verification, only programming errors are now 500 errors (they were 400). A platform fault on the client's key stays a 400 `InvalidClientAttestation`, since the PDS cannot tell it from a bad key.
- A malformed Bearer token on `com.atproto.repo.uploadBlob` is a 400 `InvalidToken` (it was a 500).

**Tighter checks:**

- Legacy session tokens are pinned to HS256 (ES256K behind an entryway) and must carry `exp`; an `iat` more than 60 s in the future is rejected, and so are tokens with padding or other non-canonical encodings.
- Entryway service JWTs and service-auth peeks get the strict JWS syntax: e.g. an empty `alg` is now a 401 `BadJwt` (it was `BadJwtAlg`).
- Client attestations must carry `iat` and live at most 3600 s, with a 5 s clock tolerance. They are verified against the OAuth provider's algorithm list, so Ed25519 and ML-DSA keys are accepted where the platform supports them. Their jti is remembered until the attestation stops being accepted.
- A delegation token's jti is remembered until `exp` + 5 s, the space stack's acceptance window (it was `exp`).

The log of DPoP proofs whose `htu` contains a query or fragment is removed: such proofs are now rejected.
