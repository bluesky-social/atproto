---
'@atproto-labs/handle-resolver-node': minor
---

**Breaking:** `createHandleResolverNode()` returns a disposable resolver (`HandleResolver & AsyncDisposable`), whose disposal only releases what it created (not a given `handleResolver`), instead of a `CachedHandleResolver`. Passed back as a `handleResolver` (here, or to `createHandleResolver()`), it is cached again.
