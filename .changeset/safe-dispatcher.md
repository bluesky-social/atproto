---
'@atproto-labs/fetch-node': minor
'@atproto/oauth-client-node': patch
'@atproto/bsky': patch
---

`buildSafeDispatcher()` builds an undici `Agent` of the major version that Node.js bundles, from options only. It applies a url policy to every request, redirect hops included, before it connects: `ssrfProtection` (on by default) sets the defaults of `allowHttp`, `allowCustomPort` and `allowPrivateIps`, next to `allowIpHost`, `forbiddenDomainNames` and a `checkUrl` of your own, which runs first. It also takes `useSystemDnsLookup`, `lookup`, `limiter` (its limits must be non-negative integers, or it throws a `TypeError`; a request it turns away fails with `RequestLimitExceededError`, whose `retryAfterMs` spreads the requests turned away at the pace the limit admits them) and `retry`, which does not retry a request the limiter turns away (its `code` is `ERR_REQUEST_LIMIT_EXCEEDED`). `Dispatcher` is the undici `Dispatcher` type of the program's `@types/node`, so its API follows the undici major those types describe.

`buildSafeDispatcher()` and `createSafeFetch()` share their defaults: 10 seconds for `headersTimeout` and `bodyTimeout`, 512 KiB for `maxResponseSize`, and `DEFAULT_FORBIDDEN_DOMAIN_NAMES`. `Infinity` disables a limit.

`createSafeFetch()` takes the options of `buildSafeDispatcher()`, and leaves the url policy to its dispatcher: a refused url, the initial one included, throws `TypeError('fetch failed')` with the reason as `cause`. Its `timeout` (10 seconds) still bounds a whole call, which no activity of the peer extends, and is the default of its `headersTimeout` and `bodyTimeout`. `maxResponseSize` (formerly `responseMaxSize`, now deprecated) also bounds the decoded response body. `SafeFetchOptions` takes no type parameter.

`createDispatcherFetch(dispatcher, fetch?)` sends the requests of a `fetch()` through a dispatcher it does not own, and refuses a request that names a dispatcher of its own. It refuses the response to an `http:` or `https:` request that `fetch` did not send through the dispatcher, so a custom `fetch` (also the one of `createSafeFetch()`) must pass on the `dispatcher` of its `RequestInit`.

The transfer guard is removed: the `timeout` of `createSafeFetch()`, or a `signal` on each request of a dispatcher, bounds how long a peer can keep a request open.

Removed: `buildDispatcher()`, `BuildDispatcherOptions`, `DispatcherFetchOptions`, `createUnicastFetch()`, `UnicastFetchOptions`, `transferGuardInterceptor()`, `TransferGuardOptions`, `TransferGuardError`, `TransferGuardErrorCode`, `TransferRate` and `DEFAULT_TRANSFER_GUARD_OPTIONS`, and the deprecated aliases `safeFetchWrap()` and `SafeFetchWrapOptions` (use `createSafeFetch()` and `SafeFetchOptions`), `safeDispatchFetchWrap()` and `SafeDispatchFetchWrapOptions` (use `createDispatcherFetch()`), `unicastFetchWrap()` and `UnicastFetchWrapOptions`, `unicastLookupWrap(lookup)` (use `createUnicastLookup({ lookup })`) and `isUnicastIp()` (use `isUnicastIpHostname()`).
