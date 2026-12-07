---
'@atproto/bsky': patch
---

Return 401 `InvalidToken` instead of 500 for a bearer token that isn't a JWT.
