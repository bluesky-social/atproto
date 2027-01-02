---
'@atproto-labs/fetch-node': minor
'@atproto/oauth-client-node': patch
'@atproto/bsky': patch
---

`buildSafeDispatcher()` builds an undici 8 `Agent`, whatever undici Node.js bundles, from options only. It applies a url policy to every request, redirect hops included, before it connects: `ssrfProtection` (on by default) sets the defaults of `allowHttp`, `allowCustomPort` and `allowPrivateIps`, next to `allowIpHost`, `forbiddenDomainNames` and a `checkUrl` of your own, which runs first. It also takes `useSystemDnsLookup`, `lookup` and `limiter` (its limits must be non-negative integers, or it throws a `TypeError`; a request it turns away fails with `RequestLimitExceededError`, whose `code` is `ERR_REQUEST_LIMIT_EXCEEDED` and whose `retryAfterMs` spreads the requests turned away at the pace the limit admits them). `Dispatcher` is the `Dispatcher` type of undici 8.

`buildSafeDispatcher()` and `createSafeFetch()` share their defaults: 10 seconds for `headersTimeout` and `bodyTimeout`, 300 seconds for `requestTimeout`, 512 KiB for `maxResponseSize`, and `DEFAULT_FORBIDDEN_DOMAIN_NAMES`. `Infinity` disables a limit. `requestTimeout` bounds the time to send a request, its body included, which `headersTimeout` does not: a request whose response has not started `requestTimeout` after it was dispatched fails with `RequestTimeoutError`, whose `code` is `ERR_REQUEST_TIMEOUT`. A request holds its `limiter` slot until its response headers arrive, however its body is written.

`createSafeFetch()` takes the options of `buildSafeDispatcher()`, and leaves the url policy to its dispatcher: a refused url, the initial one included, throws `TypeError('fetch failed')` with the reason as `cause`. Its `timeout` (10 seconds) still bounds a whole call, which no activity of the peer extends, and is the default of its `headersTimeout` and `bodyTimeout`. `maxResponseSize` (formerly `responseMaxSize`, now deprecated) also bounds the decoded response body. `SafeFetchOptions` takes no type parameter.

`createDispatcherFetch(dispatcher, fetch?)` sends the requests of a `fetch()` through an undici 8 dispatcher it does not own, translating the handlers of the `fetch()` of Node.js 22 and 24 (undici 6 and 7), and throws on an undici major it does not know. It refuses a request that names a dispatcher of its own. It refuses the response to an `http:` or `https:` request that `fetch` did not send through the dispatcher, so a custom `fetch` (also the one of `createSafeFetch()`) must pass on the `dispatcher` of its `RequestInit`.

The transfer guard is removed: the `timeout` of `createSafeFetch()`, or a `signal` on each request of a dispatcher, bounds how long a peer can keep a request open.

Removed: `buildDispatcher()`, `BuildDispatcherOptions`, `DispatcherFetchOptions`, `createUnicastFetch()`, `UnicastFetchOptions`, `transferGuardInterceptor()`, `TransferGuardOptions`, `TransferGuardError`, `TransferGuardErrorCode`, `TransferRate` and `DEFAULT_TRANSFER_GUARD_OPTIONS`, and the deprecated aliases `safeFetchWrap()` and `SafeFetchWrapOptions` (use `createSafeFetch()` and `SafeFetchOptions`), `safeDispatchFetchWrap()` and `SafeDispatchFetchWrapOptions` (use `createDispatcherFetch()`), `unicastFetchWrap()` and `UnicastFetchWrapOptions`, `unicastLookupWrap(lookup)` (use `createUnicastLookup({ lookup })`) and `isUnicastIp()` (use `isUnicastIpHostname()`).
