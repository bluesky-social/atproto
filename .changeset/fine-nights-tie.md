---
'@atproto/lex-rpc': patch
---

Only send the credentials (`Authorization`, `Proxy-Authorization` and `Cookie`) of the `buildAgent()` config headers to the service origin, and reject subscriptions to another origin. `buildAgent()` now throws a `TypeError` for an invalid service URL (`xrpc()` requests fail without retries). Document the expected redirect behavior of `FetchHandler` (matching WHATWG `fetch()`), and export the `isReadableStream` helper.
