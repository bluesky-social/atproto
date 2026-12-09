---
'@atproto/lex-space': patch
---

Sign client attestations for an OAuth client (`clientAttestationProviderForOAuthClient`) with its declared `token_endpoint_auth_signing_alg`, unless `options.alg` is given. The keyset's long-term order would otherwise pick ML-DSA when it holds an ML-DSA key, which Node.js 22 and jose-5 space hosts reject. `clientAttestationProviderFor` takes `options.alg`, passed in the header to a `Keyset` signer; an `@atproto/crypto` keypair whose `jwtAlg` differs from it throws a `TypeError` at creation.
