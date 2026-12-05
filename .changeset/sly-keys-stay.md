---
"@atproto/bsky": patch
---

Stop sending the blob rate limit bypass header when a PDS redirects a blob request to another origin, such as a presigned S3 URL.
