---
"@atproto/xrpc-server": minor
---

Remove the `extractUrlNsid()` export, in favor of the new `extractReqNsid(req)`: `extractUrlNsid(req.originalUrl)` becomes `extractReqNsid(req)`. It returns the NSID of a request's XRPC path, read from `originalUrl` for express requests and from `url` otherwise, or `undefined` when the path is not a valid XRPC path. `extractReqNsid()` and `parseReqNsid()` now parse the path of a request once and cache the result on the request, so they can be called any number of times per request at no extra cost. Later calls return the cached result, even if the request's `url` changed in between.

XRPC paths must be at the root: mount `server.router` on the express app without a path. The catchall and the handling of malformed `/xrpc/` paths now read the NSID from the request's original URL, so under a mount path (e.g. `app.use('/api', server.router)`) the requests they serve get `InvalidRequest`.
