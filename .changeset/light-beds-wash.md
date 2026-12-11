---
"@atproto/bsky": patch
---

`/blob/` asks a PDS listed in `BSKY_BLOB_REDIRECT_DOWNSTREAM_HOSTNAMES` with `HEAD` for a `HEAD` request, and passes its headers on without downloading the blob. Such a PDS answers a `HEAD` without redirecting to a URL presigned for `GET`, which would answer the `HEAD` client `403`. Other PDSes are still asked with `GET`, as some implementations do not route `HEAD` to `getBlob`.
