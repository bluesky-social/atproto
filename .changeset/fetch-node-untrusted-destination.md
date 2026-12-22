---
'@atproto-labs/fetch-node': patch
---

Add `untrustedDestinationInterceptor`, an undici dispatcher interceptor that reports the requests it dispatches as sent to a destination users chose, by tracing each dispatch on the `UNTRUSTED_DESTINATION_CHANNEL` diagnostics channel. The dispatchers of `createSafeFetch()`, `createUnicastFetch()` and `createDispatcherFetch()` compose it.
