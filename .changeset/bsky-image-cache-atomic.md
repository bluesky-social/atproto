---
'@atproto/bsky': patch
---

Write image cache entries to a temporary file and rename them into place once complete, so that a request never gets served a partially written or failed entry
