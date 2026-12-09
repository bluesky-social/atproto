---
"@atproto/crypto": patch
---

Add opt-in ML-DSA (FIPS 204) keys for the ML-DSA-44, ML-DSA-65 and ML-DSA-87 parameter sets: `MlDsaKeypair`, and `mlDsaPlugins` for `did:key` parsing and formatting (multicodecs `mldsa-44-pub`, `mldsa-65-pub` and `mldsa-87-pub`) and signature verification. The did:key helpers and `verifySignature` take a `plugins` option and accept ML-DSA keys only when it includes them. Signatures are pure ML-DSA over the message bytes with an empty context.
