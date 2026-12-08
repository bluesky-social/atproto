---
'@atproto/jwk': patch
---

Fix `Key.publicJwk` and `Keyset.publicJwks` exposing the private members of RSA keys other than `d` (`p`, `q`, `dp`, `dq`, `qi`, `oth`). Public JWKs are now built from a list of public members (`pickPublicMembers`), and `isPrivateJwk` / `isPublicJwk` check every private JWK member, including `priv` of ML-DSA (`AKP`) keys.

**Rotate RSA keys whose public JWK was published with an earlier version** (an OAuth client's `jwks` or `jwks_uri`): it holds their prime factors. `jwkPubSchema` now rejects such a JWK, and `jwksPubSchema` ignores it, so a client that still publishes one can no longer authenticate with that key, and client metadata embedding one fails validation (`Missing or inactive key`).
