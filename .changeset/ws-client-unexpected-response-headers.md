---
'@atproto/ws-client': patch
---

Expose the response `headers` on `UnexpectedResponseError`, alongside its `status` and `statusText`. Its constructor now takes them as a required third argument: `new UnexpectedResponseError(status, statusText, headers)`.
