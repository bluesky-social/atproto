---
'@atproto/oauth-resolver': patch
---

The metadata resolvers bound the metadata they fetch, whatever the `safeFetch` they are given: to 10 seconds and 256 KiB by default, which their `timeout` and `maxSize` options change.
