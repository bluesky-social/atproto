---
'@atproto/pds': patch
---

Instrument the requests the PDS proxies to upstream services, from the catchall or from the handlers of its methods, when its telemetry module is loaded:

- `xrpc.proxy.time_to_headers` records the time from sending a request upstream to the response headers (or to the failure), by method (`xrpc.method`, `unknown` from the catchall), upstream service (`xrpc.proxy`: the configured AppView `#bsky_appview`, moderation and report services `#atproto_labeler`, and the `did:...#<id>` values in `PDS_OTEL_XRPC_KNOWN_PROXIES` as is, `unknown` for any other) and result (`xrpc.proxy.result`: `ok`, `rejected` for a 4xx, `error` for a 5xx, `limited` when the PDS's own limit turned the request away, `unreachable`, `upstream_aborted` when the upstream response failed after its headers, `client_aborted` when the client disconnected first).
- The span of the xrpc-server handler that forwards a request gets `xrpc.proxy` and, while it lasts, `xrpc.proxy.result`.

The HTTP client duration metric now only keeps the addresses of the configured services (plus `PDS_OTEL_CLIENT_ADDRESS_ALLOWLIST`), with its buckets changed to 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10 and 30 seconds. The catchall now throws its errors rather than passing them to `next()`, so that an error after the client disconnected is logged at info level, like for the methods.
