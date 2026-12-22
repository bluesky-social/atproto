---
'@atproto-labs/fetch': minor
'@atproto-labs/fetch-node': minor
---

**Breaking:** `fetchOkProcessor()` and `fetchOkTransformer()` take an options object (`{ customMessage, statusCodes }`) instead of a custom message. `statusCodes` lists the only status codes accepted (any 2xx status by default).
