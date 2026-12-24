---
"@atproto/xrpc-server": minor
---

Report how the requests to methods and to the catchall are handled on `node:diagnostics_channel` channels, for observability tools to subscribe to (e.g. the XRPC server instrumentation of `@atproto-labs/opentelemetry-node`):

- `XRPC_REQUEST_CHANNEL` (`@atproto/xrpc-server:request`) is published when a method or the catchall starts handling a request, with the request, its response, its route (`method` or `catchall`) and its NSID.
- The tracing channels of `XRPC_STEP_CHANNELS` (`@atproto/xrpc-server:auth`, `:input`, `:rate_limit` and `:handler`) trace each step of handling a request with `tracePromise()`, with the request and its response, then the step's result (e.g. a method's input or output) or error.

The protected `createHandlerInternal()` takes the NSID of the method as its first argument.
