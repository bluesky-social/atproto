---
'@atproto/bsky': patch
---

Return a 400 `InvalidRequest` from `app.bsky.feed.getPosts` when a requested at-uri uses a handle authority instead of a DID, rather than failing with a 500 during hydration
