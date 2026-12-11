---
"@atproto/ozone": patch
---

Follow redirects when the blob diverter fetches blobs from a PDS, so diverts keep working with PDSes that redirect `getBlob` to presigned S3 URLs.
