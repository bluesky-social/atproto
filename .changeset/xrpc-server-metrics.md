---
"@atproto-labs/opentelemetry-node": patch
---

Add opt-in XRPC server metrics (`xrpcMetrics` option of `setup()`): `xrpc.server.time_to_headers`, `xrpc.server.self_time` (time to headers minus the time spent waiting for other services) and `xrpc.server.response.aborted`, by how each request was served (`xrpc.mode`, `xrpc.service`, `xrpc.input`, `xrpc.output`). Also add the `httpClientAddressAllowlist` option, which reports any other `server.address` of the HTTP client duration metric as `_OTHER`, and `createFileModuleDefinition()` to instrument a service's own files.
