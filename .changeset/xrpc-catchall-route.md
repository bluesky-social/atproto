---
"@atproto/xrpc-server": minor
---

Serve the catchall as the express route `/xrpc/:nsid` instead of a middleware, so requests it handles (e.g. the PDS's proxied requests) carry that route in express and its OpenTelemetry instrumentation (`http.route`). Methods added after construction still take precedence, and malformed `/xrpc/` paths still get `InvalidRequest` ("invalid xrpc path"). The `catchall` instance property is removed: the route's request handler is built by the protected method `createCatchallHandler()`. A promise returned by the `catchall` option is awaited, and its rejection handled as an error of the request.

Requests to methods and to the catchall now handle client disconnects and errors the same way:

- The handler `signal` is aborted once the response is closed, either after it was fully sent or when the client disconnected, for procedures too (it used to be aborted for queries only, and only on a disconnect). Once it is aborted, requests stop before their handler or the `catchall` option runs, and requests whose response closed before they were handled are dropped.
- An error thrown after the client disconnected is logged at info level instead of being handled as an error of the request. An error thrown after the response was fully sent, or after the response was destroyed with an error (e.g. by a stream piped to it that failed), is still handled as an error of the request. A thrown value that is not an `Error` reaches the `errorParser` option as converted by `XRPCError.fromError()`.
- An error handled after the response headers were sent is logged, and the response destroyed unless it was already ended or destroyed. It is no longer passed on to the error handlers after the router, nor to express's final handler, which destroyed the request's socket even when the response was complete or its keep-alive connection had moved on to another request.
