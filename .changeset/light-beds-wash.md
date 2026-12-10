---
"@atproto/bsky": patch
---

`/blob/` asks the PDS with `HEAD` for a `HEAD` request, and passes its headers on without downloading the blob. A PDS that redirects `getBlob` to a URL presigned for `GET` answers a `HEAD` without that redirect, so `BSKY_BLOB_REDIRECT_DOWNSTREAM_HOSTNAMES` no longer sends a `HEAD` client to a URL that answers it `403`.
