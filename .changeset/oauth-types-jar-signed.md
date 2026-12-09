---
'@atproto/oauth-types': minor
---

**Breaking:** `oauthAuthorizationRequestJarSchema` accepts signed request objects only: unsigned (`alg: none`) ones are rejected. Client metadata `jwks` accept ML-DSA (`AKP`) and `alg: 'Ed25519'` keys, and ignore Ed448 keys, non-canonical keys and any JWK holding a private member (from `@atproto/jwk`'s `jwksPubSchema`).
