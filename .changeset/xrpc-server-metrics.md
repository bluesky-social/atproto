---
"@atproto-labs/opentelemetry-node": minor
---

Replace the XRPC HTTP instrumentation with the HTTP instrumentation and instrumentations of the XRPC packages, and remove the `xrpcMethods` option:

- For XRPC requests, the `http.route` of the HTTP server spans and duration metric is now always the method the request was routed to (`/xrpc/<nsid>`, as `@atproto/xrpc-server` registers it), `/xrpc/:nsid` for requests that were not routed to a method (e.g. served by the catchall, or CORS preflights), and `/xrpc/_health` for health checks. Rules and dashboards matching `/xrpc/{unknown}` must match `/xrpc/:nsid` instead. Server spans are named after that route, rather than after the requested NSID.
- The requests `@atproto/xrpc-server` handles (with its methods or its catchall) are instrumented from the diagnostics channels it publishes on, from the version that publishes them: their HTTP server span gets `xrpc.method` (the requested NSID), and `xrpc.phase` when they fail, and each step of their handling gets a span (`xrpc.auth`, `xrpc.input`, `xrpc.rate_limit`, `xrpc.handler`), the parent of the spans started while it runs. A step that fails gets the status of the response as `error.type`, and is an error span for server errors (5xx) only. HTTP server spans no longer get `xrpc.proxied` and `xrpc.proxy` (a service that forwards requests reports the services it forwards them to itself, e.g. the PDS). HTTP client spans no longer get `xrpc.method` and `xrpc.proxied`, and keep `xrpc.proxy`: the `atproto-proxy` header they send, whatever the client that added it.
- XRPC calls made with `@atproto/xrpc` (e.g. the `Agent` of `@atproto/api`) or `@atproto/lex-rpc` (e.g. the `Client` of `@atproto/lex-client`) get a client span named after their method, with `xrpc.method`, and `error.type` when it fails.

Record XRPC server metrics for the requests `@atproto/xrpc-server` handles: `xrpc.server.time_to_headers` and `xrpc.server.response.aborted`, by how their bodies are handled (`xrpc.input`, `xrpc.output`), and for the requests answered with an error, by status (`error.type`, 4xx and 5xx) and by the step that failed (`xrpc.phase`). `xrpcMetrics: false` drops them.

Report `_OTHER` as the `server.address` of the HTTP client duration metric, without `server.port`, for the requests that `@atproto-labs/fetch-node` reports as sent to a destination users chose. Their HTTP client span keeps their host.
