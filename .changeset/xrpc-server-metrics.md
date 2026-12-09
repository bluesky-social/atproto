---
"@atproto-labs/opentelemetry-node": minor
---

Replace the XRPC HTTP instrumentation with `XrpcInstrumentation`, now exported, and remove the `xrpcMethods` option. For XRPC requests, the `http.route` of the HTTP server duration metric is now always the method the request was routed to (`/xrpc/<nsid>`, as `@atproto/xrpc-server` registers it), `/xrpc/{unknown}` for requests that were not routed to a method (e.g. served by the catchall), and `/xrpc/{preflight}` for CORS preflights.

Record XRPC server metrics: `xrpc.server.time_to_headers`, `xrpc.server.self_time` (time to headers minus the time spent waiting for other services) and `xrpc.server.response.aborted`, by how each request was served (`xrpc.mode`, `xrpc.service`, `xrpc.input`, `xrpc.output`). The `xrpcMetrics` option of `setup()` configures them, and `xrpcMetrics: false` drops them. Also add the `httpClientAddressAllowlist` option, which reports any other `server.address` of the HTTP client duration metric as `_OTHER` and re-buckets it, and `createFileModuleDefinition()` to instrument a service's own files.
