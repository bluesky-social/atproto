# Node.js fetch utilities

Fetch helpers for Node.js 22+ that help protect services when fetching URLs supplied by users.

## Usage

Create a fetch wrapper once and reuse it:

```js
import { createSafeFetch } from '@atproto-labs/fetch-node'

const safeFetch = createSafeFetch()
const response = await safeFetch('https://api.github.com/repos/nodejs/node', {
  redirect: 'follow',
})
const data = await response.json()

// Closes its connections once no longer needed
await safeFetch.destroy()
```

By default, `createSafeFetch` allows HTTPS on port 443 only, and refuses private and reserved IP addresses and a list of forbidden domains (`DEFAULT_FORBIDDEN_DOMAIN_NAMES`). Its dispatcher applies these checks to every request it sends, redirects included, before it connects, and checks IP addresses again when connecting. A refused request fails with `TypeError('fetch failed')`, whose `cause` gives the reason.

The fetch functions this package creates own an undici dispatcher: dispose of them with `destroy()` (or `await using`, through `Symbol.asyncDispose`) to close its connections.

Pass `redirect` explicitly on each call: use `'follow'`, `'manual'`, or `'error'`. If you supply a custom `fetch`, it must honor Undici's `dispatcher` option; do not pass a separate dispatcher on individual calls.

### Limits

`createSafeFetch()` and `buildSafeDispatcher()` apply the same limits by default. Set a limit to `Infinity` to disable it.

- `headersTimeout` (10 seconds): the longest wait for the response headers. Each 1xx response restarts it.
- `bodyTimeout` (10 seconds): the longest wait between two chunks of the response body.
- `requestTimeout` (5 minutes): the longest time to send a request, its body included, which `headersTimeout` does not bound. The start of the response stands in for the end of the request: a request whose response has not started `requestTimeout` after it was dispatched fails with `RequestTimeoutError`.
- `maxResponseSize` (512 KiB): the largest response body, as received. `createSafeFetch()` also applies it to the body once decoded, so a small compressed body cannot expand past it.

`createSafeFetch()` also takes a `timeout` (10 seconds): the longest a whole call may take, redirects and response body included. No activity of the peer extends it, so that a peer cannot hold a request open by dripping its response. It is also the default of `headersTimeout` and `bodyTimeout`, so that they never cut a call shorter than `timeout`. A dispatcher of `buildSafeDispatcher()` has no such limit: pass a `signal` (e.g. `AbortSignal.timeout()`) with each request to bound it.

### Hostname resolution

Hostnames are resolved with `createResolverLookup()`, which queries DNS through a `dns.Resolver` with a 2-second timeout per query. Unlike `dns.lookup`, it doesn't use libuv's threadpool, so a few slow nameservers cannot stall every other lookup, file read or hash in the process. It doesn't read `/etc/hosts` or apply search domains either. To resolve hostnames as the rest of the process does (for example through `/etc/hosts`), set `useSystemDnsLookup: true`, which calls `dns.lookup` through one limit shared by the process, or pass any function with the signature of `net.connect`'s `lookup` option that honors `options.all`. Its results are still checked for private and reserved IP addresses. When private IPs are allowed (`allowPrivateIps: true`, the default when `ssrfProtection` is `false`), `dns.lookup` is the default instead, so local services named in `/etc/hosts` stay reachable.

## Dispatchers

`buildSafeDispatcher(options?)` builds an undici 8 `Agent`, whatever undici Node.js bundles. Its type, `Dispatcher`, is the `Dispatcher` of undici 8. Send the global `fetch()` through it with `createDispatcherFetch()`, never with the `dispatcher` option of `fetch()`: the `fetch()` of Node.js 22 and 24 (undici 6 and 7) passes handlers that undici 8 no longer accepts. It takes the options of `createSafeFetch()` that apply to a dispatcher, plus:

- `checkUrl(url)`: a check of your own, which runs first. It receives the origin of each request, redirects included, and returns a reason string to refuse it or `undefined` to allow it.
- `limiter`: limits how many requests are sent per second and at once. A request holds its slot until its response headers arrive, so `requestTimeout` bounds how long a slow request body holds one. A request it turns away fails with `RequestLimitExceededError`, whose `retryAfterMs` says when to retry.

`createDispatcherFetch(dispatcher, fetch?)` returns a `fetch()` that sends every request, redirects included, through `dispatcher`, an undici 8 dispatcher. It translates the handlers of the `fetch()` of Node.js 22 and 24 to the API of undici 8, and throws on an undici major that it does not know. It does not own `dispatcher`: destroy the dispatcher yourself.

## Other helpers

- `createResolverLookup(options?)` returns a lookup function for `net.connect` (or an Undici `Agent`'s `connect` option) that queries DNS through a `dns.Resolver`. Pass `dns.Resolver` options, such as `timeout` and `tries`, or your own `dns/promises` `Resolver`. IPv4 addresses come first.
- `createLimitedLookup({ lookup?, concurrency, timeout })` runs at most `concurrency` calls (1 by default) to `lookup` (`dns.lookup` by default) at once, so that `dns.lookup` cannot take every libuv threadpool thread. A lookup that waits and runs longer than `timeout` (5 seconds by default) fails with `ETIMEOUT`. One that is already running keeps its slot until it completes, because `dns.lookup` cannot be cancelled, so a host whose nameservers don't answer delays every lookup queued behind it. The limit only applies to lookups made through the same function, so create one and share it.
- `createUnicastLookup({ lookup? })` rejects DNS results that are not public IP addresses before connecting. It checks the results of `createResolverLookup()` unless you pass another lookup function, such as `dns.lookup`. `unicastLookup` is `createUnicastLookup({ lookup: dns.lookup })`. `isUnicastIpHostname(hostname)` checks a literal IP address and returns `undefined` for a domain name.
- This package also exports the helpers from `@atproto-labs/fetch` for working with requests, responses, errors, and fetch wrappers.

## Temporary eMudhra TLS mitigation

`emudhra-preload` blocks HTTPS connections that use any of the eight intermediate keys affected by the [eMudhra compromise](https://emudhra.we-have-a-problem.com/), as listed in [nodejs/node#66871](https://github.com/nodejs/node/pull/66871). It keeps the existing trusted roots, so other intermediates under those roots still work. Remove it once you deploy Node.js with the fix.

Node supports multiple `--import` flags. Load this before tracing and application code:

```sh
node --import=@atproto-labs/fetch-node/emudhra-preload --import=@atproto/pds/telemetry service.js
```

Or copy [`src/emudhra-preload.mjs`](src/emudhra-preload.mjs) into your image and load it directly. It needs no other files or packages:

```sh
node --import=/opt/mitigations/emudhra-preload.mjs --import=./tracing.mjs service.js
```

You can also add `--import=/opt/mitigations/emudhra-preload.mjs` to `NODE_OPTIONS`. Restart every process and discard any TLS sessions saved before the preload was installed. Resumed sessions skip the check.

The preload works with Node's HTTPS client, built-in `fetch()`, and Undici's standard connectors, including custom CAs and hostname checks. It wraps `tls.connect()` and adds the key check to the client's existing certificate check. Blocked connections fail with `CERT_REVOKED` before any HTTP request data is sent.

It checks keys during full TLS handshakes and caches up to 256 certificate results to avoid repeated work. Normal certificate validation still runs. Reusing a connection or resuming a checked session adds no key-check work.

Limits:

- Keep certificate verification enabled: do not set `rejectUnauthorized: false` or `NODE_TLS_REJECT_UNAUTHORIZED=0`.
- Clients must use `tls.connect()` after the preload runs. Other TLS libraries, direct `TLSSocket` use, and incoming client certificates are not covered. `--require` runs before `--import`, so avoid opening connections or saving a reference to `tls.connect` there.
- Workers and forked processes normally inherit the preload. Keep it enabled if you override `execArgv` or `NODE_OPTIONS`.
- A server can also be blocked if it sends an unused certificate with one of the eight keys. Unlike Node's native fix, this preload cannot check only the certificate path OpenSSL chose.
