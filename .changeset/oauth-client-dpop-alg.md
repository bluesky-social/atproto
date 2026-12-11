---
'@atproto/oauth-client': patch
---

When the authorization server does not list its `dpop_signing_alg_values_supported`, sign DPoP proofs with the first asymmetric signing algorithm of the key, rather than with its first algorithm, which can be a key agreement one (e.g. `ECDH-ES` for an EC key without `"alg"`, such as those made by `JoseKey.generate()`).
