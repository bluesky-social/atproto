---
'@atproto/xrpc-server': patch
'@atproto/pds': patch
---

`XRPCError` takes `headers` to send with the error response, exposed to browsers through CORS. They are sent as they are: set only headers that are safe to send downstream.

A request the AppView limit turns away is answered 503 with `Retry-After` (rather than 429), whatever handler made it, through the server's `errorParser`. The PDS's own requests to the AppView go through the same dispatcher as the proxied ones, so they follow the `PDS_PROXY_*` settings too.

`PDS_PROXY_TIMEOUT` (60 seconds by default, `0` disables it) bounds a whole proxied request to a service that a DID document names, response body included, so that a service cannot keep it open by dripping its response. It does not apply to the configured AppView and chat services. The PDS refuses to start when `PDS_PROXY_TIMEOUT`, `PDS_PROXY_HEADERS_TIMEOUT` or `PDS_PROXY_BODY_TIMEOUT` is negative. A service that a DID document names is also refused when its host is in the forbidden domain names (example.com, example.org, example.net, googleusercontent.com).

`PDS_PROXY_MAX_RETRIES` is removed: the PDS no longer retries a proxied request that fails on a socket error, and ignores the variable.
