---
'@atproto/oauth-provider': minor
---

Move from jose and `@atproto/jwk-jose` to `@atproto/jwk` and `@atproto/jwk-node`.

**Breaking:**

- `@atproto/oauth-provider/provider` no longer exports `JoseKey` or jose's types. It exports `importKey` (synchronous), `generateKey` and the types `NodeKeyInput` and `ImportKeyOptions` from `@atproto/jwk-node`: `await JoseKey.generate(['ES256'], 'key-1')` → `await generateKey(['ES256'], { kid: 'key-1' })`, `JoseKey.fromKeyLike(secret, undefined, 'HS256')` → `importKey({ format: 'raw-secret', key, alg: 'HS256' })`.
- Access and ephemeral tokens are signed with short algorithms only (never ML-DSA, whose signatures are too large for a header), and `new OAuthProvider()` throws `JwkNotFoundError` when the keyset holds no private signing key for one (e.g. an ML-DSA-only or public-only keyset). Alg-less signing follows the short-algorithm order (ES256 > EdDSA > Ed25519 > ES384 > ES512 > ES256K > PS\* > RS\* > HS\*; it was EdDSA > ES256K > ES256 > PS\* > HS\*), so a keyset with several keys may switch algorithm, e.g. [ES256K, ES256] → ES256, [ES256K, ES384] → ES384, [EdDSA-bound, ES256] → ES256. There is no option to pin it yet: keep only the key every resource server trusts as a private signing key (the others public-only) until they all trust the new algorithm.
- One list of algorithms (`getVerifyAlgorithms()`, now exported from `@atproto/oauth-provider/verifier`: ES256 first, ML-DSA last where the platform supports it) feeds the `request_object_signing_alg_values_supported`, `token_endpoint_auth_signing_alg_values_supported` and `dpop_signing_alg_values_supported` metadata, the DPoP `WWW-Authenticate` challenge and every verification. `none` is no longer advertised.
- Tighter checks:
  - DPoP proofs whose `htu` has a query or a fragment, even an empty one (an `htu` ending in `?` or `#`), are rejected (`invalid_dpop_proof`). This affects `@atproto/oauth-client` < 0.3.18.
  - Client assertions must carry `exp`, a `kid`, a single `aud` (the issuer) and the client's registered `token_endpoint_auth_signing_alg`, and may be typed `client-authentication+jwt`; their jti is remembered until the token stops being accepted.
  - A confidential client that signs its DPoP proofs with its client-authentication key is rejected (`invalid_request`, at PAR and the token endpoint): the check compared a SHA-512 thumbprint with a SHA-256 one, and never matched.
  - Client metadata whose `token_endpoint_auth_signing_alg`, or non-`none` `request_object_signing_alg`, is not a verified algorithm is rejected (`invalid_client_metadata`).
  - Unsigned request objects (`alg: none`) are rejected (`invalid_request`).
  - Tokens and proofs get `@atproto/jwk`'s strict syntax checks (canonical base64url, no duplicate JSON members).
- Error mapping: JOSE faults in the provider's own keys or platform (`JoseInternalError`) are now 500 errors; they were 401 on resource requests (`authenticateRequest`) and the ephemeral API, 400 at the authorization server endpoints, and 200 on revoke. Token faults keep their 4xx. Non-JOSE errors inside the JAR, client-assertion and DPoP verification (programming errors only) now propagate (500 at the AS; they were 400/401). By-value request objects at the authorization endpoint follow the same mapping on the error page.
- Revoking an access token whose signing key is past its JWK `exp`/`nbf` answers 200 but deletes nothing; revoke by its refresh token instead.
- Fractional NumericDates are accepted (client assertions and request objects with a fractional `iat` no longer fail within its second), but a fractional `exp` is rejected during its last partial second (jose accepted it until `ceil(exp)` plus the tolerance).
- Replay TTLs are whole seconds, clamped (a fractional, just-past or huge `exp` was a Redis error, a 500 at the entryway). `ReplayManager.uniqueAuth`, `uniqueDpop` and `uniqueSpaceToken` take a required `acceptableUntil` (epoch seconds; a non-finite value throws) in place of the optional `exp`, and `uniqueDpop` drops its unused `clientId` parameter.
- `DpopProof` gains `acceptableUntil`, which `onDecodeToken` hooks see.
- `Signer.sign` takes an optional `JwsAlgorithmSelection`, `Signer.verify` requires its options (`typ`, `audience`), and `verifyAccessToken` uses `audience: null`.
- `Client.authenticate` returns `{ clientAuth, acceptableUntil?, jktSha256? }`, and `Client.decodeRequestObject` accepts signed JWTs only. `authJwkThumbprint` is removed.

The package now ships a README, with a note for self-hosters on header size limits for ML-DSA DPoP proofs. The jose dependency is removed.
