---
'@atproto/jwk': patch
---

Add `extractJktComponents(jwk)`, which returns the members of a JWK that its RFC 7638 thumbprint is computed over (e.g. `crv`, `kty`, `x` and `y` for an EC key), in the lexicographic order the thumbprint's JSON serialization requires. It throws a `TypeError` for an unsupported `kty`.
