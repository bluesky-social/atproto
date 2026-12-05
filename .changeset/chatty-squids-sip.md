---
"@atproto/pds": minor
---

Redirect S3-backed `getBlob` requests to short-lived presigned download URLs after checking account and blob availability. Continue streaming disk-backed blobs directly. Set `PDS_BLOBSTORE_S3_PRESIGNED_DOWNLOADS=false` to keep streaming S3 blobs through the PDS when clients cannot reach the S3 endpoint.
