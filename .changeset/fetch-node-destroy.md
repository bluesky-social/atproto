---
'@atproto-labs/fetch-node': patch
---

The fetch functions returned by `createSafeFetch()`, `createUnicastFetch()` and `createDispatcherFetch()` expose `destroy()` alongside `Symbol.asyncDispose`, both resolving `undefined`.
