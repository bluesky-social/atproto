---
'@atproto-labs/fetch-node': patch
---

`createSafeFetch()` takes a `checkUrl` option: a URL policy applied, before its own, to every request it sends, each redirect hop included.
