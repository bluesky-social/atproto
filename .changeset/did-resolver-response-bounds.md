---
'@atproto-labs/did-resolver': patch
---

`DidWebMethod` bounds the DID documents it fetches, whatever the `safeFetch` it is given: to 10 seconds and 256 KiB.
