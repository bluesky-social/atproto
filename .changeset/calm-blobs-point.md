---
"@atproto/bsky": patch
---

Add `BSKY_BLOB_REDIRECT_DOWNSTREAM_HOSTNAMES` (empty by default): a comma-separated list of PDS hostnames, such as `pds.example.com`, or `.example.com` for its subdomains. When a listed PDS redirects `getBlob` (such as to a presigned S3 URL), `/blob/` answers with a `307` to the same location, with `Cache-Control: no-store`, instead of following the redirect and streaming the blob. The redirects of other PDSes are still followed. It is an allowlist because a listed PDS can make `/blob/` redirect anywhere (an open redirect), so list only PDSes you trust. A redirect to anything but an `https:` URL without credentials is answered `502`. Enable it only once every `/blob/` client follows redirects and checks the blob's CID itself.
