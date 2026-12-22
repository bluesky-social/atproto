---
'@atproto-labs/fetch': patch
'@atproto-labs/fetch-node': patch
---

Add `createTimedFetch()`, and deprecate `timedFetch` in its favor. It passes its input and init on to the fetch it wraps, without building a `Request` from them.
