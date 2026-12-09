---
"@atproto/xrpc-server": patch
---

Serve the catchall as the express route `/xrpc/:nsid` instead of a middleware, so requests it handles (e.g. the PDS's proxied requests) carry that route in express and its OpenTelemetry instrumentation (`http.route`). Methods added after construction still take precedence, and malformed `/xrpc/` paths still get `InvalidRequest` ("invalid xrpc path").
