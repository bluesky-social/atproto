---
'@atproto-labs/fetch': patch
'@atproto-labs/fetch-node': patch
---

`bindFetch()` properly types the input fetch function to be called with a single `Request` argument instead of separate `input` and `init` arguments.
