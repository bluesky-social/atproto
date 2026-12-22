---
'@atproto-labs/fetch': patch
'@atproto-labs/fetch-node': patch
---

Keep the utilities working in React Native apps, whose `Headers`, `Request` and `Response` come from the whatwg-fetch polyfill:

- `createTimedFetch()` and `fetchMaxSizeProcessor()` return the response as is when they can't wrap its body (whatwg-fetch's `Response` can't be built from a stream): there, `createTimedFetch()` only bounds the wait for the response, and `fetchMaxSizeProcessor()` only checks `Content-Length`.
- The `Request` built by `asRequest()` (and so by the request transforms, `bindFetch()` and `loggedFetch()`) keeps its `redirect` mode, which whatwg-fetch's `Request` drops, so that `expo/fetch` honors it.
