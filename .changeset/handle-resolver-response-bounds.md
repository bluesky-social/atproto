---
'@atproto-labs/handle-resolver': patch
---

`WellKnownHandleResolver` bounds the responses of the handle well-known endpoint, whatever the `safeFetch` it is given: to 3 seconds and 256 KiB.
