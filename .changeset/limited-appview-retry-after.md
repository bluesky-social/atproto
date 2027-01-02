---
'@atproto/xrpc-server': patch
'@atproto/pds': patch
---

`XRPCError` takes `headers` to send with the error response, exposed to browsers through CORS. They are sent as they are: set only headers that are safe to send downstream.

A request the AppView limit turns away is answered 503 with `Retry-After` (rather than 429), whatever handler made it, through the server's `errorParser`. The PDS's own requests to the AppView go through the same dispatcher as the proxied ones, so they follow the `PDS_PROXY_*` settings too.

`PDS_PROXY_TIMEOUT` (60 seconds by default, `0` disables it) bounds a whole proxied request to a service that a DID document names, response body included, so that a service cannot keep it open by dripping its response. It does not apply to the configured AppView and chat services. `PDS_PROXY_REQUEST_TIMEOUT` (by default 30 seconds, or `PDS_PROXY_HEADERS_TIMEOUT` when that is longer, even when `PDS_PROXY_HEADERS_TIMEOUT` is `0`; `0` disables it) bounds the time to send a proxied request, its body included, for every service, the AppView and chat included: a request whose response has not started this long after it was sent fails, so that a client that writes its body slowly cannot hold a slot of the AppView limit. The PDS refuses to start when `PDS_PROXY_TIMEOUT`, `PDS_PROXY_HEADERS_TIMEOUT`, `PDS_PROXY_BODY_TIMEOUT` or `PDS_PROXY_REQUEST_TIMEOUT` is negative, or `PDS_PROXY_TIMEOUT` is above 2147483647. A service that a DID document names is also refused when its host is in the forbidden domain names (example.com, example.org, example.net, googleusercontent.com).

Both timeouts also bound a proxied procedure that streams a large request body, such as a video upload through `atproto-proxy`: raise `PDS_PROXY_REQUEST_TIMEOUT` and `PDS_PROXY_TIMEOUT` for uploads that take longer to send.

The catch-all proxy passes an upstream error response on as it is, body and content headers included (a 500 is answered 502), rather than re-encoding it as an XRPC JSON error, and no longer logs it.

`PDS_PROXY_MAX_RETRIES` is removed: the PDS no longer retries a proxied request that fails on a socket error, and ignores the variable.
