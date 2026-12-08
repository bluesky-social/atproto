---
"@atproto/bsky": patch
---

Add `BSKY_BLOB_REDIRECT_DOWNSTREAM` (off by default). When set to `true`, `/blob/` answers a PDS that redirects `getBlob` (such as to a presigned S3 URL) with a `307` to the same location, with `Cache-Control: no-store`, instead of following the redirect and streaming the blob. A redirect to anything but an `https:` URL without credentials is answered `502`. Enable it only once every `/blob/` client follows redirects and checks the blob's CID itself.
