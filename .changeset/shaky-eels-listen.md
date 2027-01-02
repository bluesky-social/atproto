---
'@atproto/pds': patch
'@atproto/oauth-provider': patch
'@atproto/xrpc-server': patch
---

An OAuth error from the authentication of an XRPC request is sent with its headers (`WWW-Authenticate`, `Retry-After`), exposed to browsers, and the headers exposed before it (`DPoP-Nonce`) stay exposed. The PDS's error handler for its other routes answers through `errorParser`: it sends and exposes the headers of an error, and answers a request that the AppView limit turned away with 503 and `Retry-After`.

`JsonResponse` takes `headers`, which `jsonHandler` appends to the response and lists in `Access-Control-Expose-Headers` (all but `Set-Cookie`). The OAuth and API routes send the headers of their errors this way. `jsonHandler` fails when the response headers were already sent.

An `Access-Control-Expose-Headers` header among the headers of an error (`XRPCError`, `JsonResponse`, or the PDS's error handler) lists more headers to expose, next to the error's own. The list is appended to the response, so that the headers exposed before the error was thrown stay exposed.
