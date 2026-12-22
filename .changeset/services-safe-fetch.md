---
'@atproto/bsky': patch
'@atproto/dev-env': patch
'@atproto/ozone': patch
'@atproto/pds': patch
---

Pass a `safeFetch` to the identity resolvers, and dispose of the identity resolvers and fetch functions on shutdown.
