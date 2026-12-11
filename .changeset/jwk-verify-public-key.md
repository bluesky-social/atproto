---
'@atproto/jwk-jose': patch
'@atproto/jwk-webcrypto': patch
---

Verify JWTs with the public key. `WebcryptoKey#verifyJwt()` always failed, and so did `JoseKey#verifyJwt()` with a private key on jose's WebCrypto build (browsers, Deno, Bun, …), as WebCrypto does not verify with a private key.
