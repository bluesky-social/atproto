---
'@atproto/bsky': patch
---

Verify JWTs with `@atproto/jwk` and `@atproto/jwk-node` instead of jose and `@noble/curves` (internal only).

- Bearer tokens on the standard verifiers (service JWTs, entryway session tokens and `bsg+jwt` tokens) and on the `internal+jwt` verifier are decoded strictly before verification: canonical base64url segments (no padding, no `+/`, zero trailing bits), strict UTF-8 without a BOM, header and payload JSON objects without duplicate members, at most 32 KiB. A token that fails is a 401 `InvalidToken` ("Malformed token"). jose and xrpc-server's parser accepted some of these: for example, a service JWT whose payload has a duplicate `iss` was verified with the last `iss`. A Bearer token whose payload is not valid JSON is now a 401 instead of a 500 on the standard verifiers. The moderation-service verifiers (`modService`, `roleOrModService`) are unchanged: they still parse service JWTs with xrpc-server's parser.
- A fault in the AppView's own keys or platform while verifying an entryway session token, or a `bsg+jwt` or `internal+jwt` HMAC token, is a 500 (it was a 401).
- Entryway session tokens must carry `exp`. `bsg+jwt` and `internal+jwt` tokens get the strict syntax and claim checks: registered-claim types, NumericDate range, `iat` ≤ `exp`, and an `iat` more than 60 s in the future rejected.
- The 401s of these verifiers carry the `@atproto/jwk` error as `cause`.
- The service-auth `verifySig` imports DID keys with `node:crypto`; a bad key is still a 401 `BadJwtSignature`.
