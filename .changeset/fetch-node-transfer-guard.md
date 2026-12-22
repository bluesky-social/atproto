---
'@atproto-labs/fetch-node': minor
---

The dispatchers of `createSafeFetch()`, `createUnicastFetch()` and `createDispatcherFetch()` guard their transfers by default (`transferGuardInterceptor`): a deadline for the response headers, a bound on 1xx responses and a minimum transfer rate. `createSafeFetch()` takes the transfer guard options, and an invalid one throws a `TypeError`. Export `transferGuardInterceptor` and `buildDispatcher()`.
