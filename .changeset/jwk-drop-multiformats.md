---
'@atproto/jwk': patch
---

Remove the `multiformats` dependency, decoding JWT segments with `Uint8Array.fromBase64()` where available.
