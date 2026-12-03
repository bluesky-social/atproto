---
'@atproto/bsky': patch
---

Render external embed modality views whose image exceeds its Lexicon `maxSize` (e.g. an oversized `coverImage`) instead of dropping the view. Images that are invalid in other ways are omitted from the view. The Atmosphere timelines apply the same rule, so these records keep their activity and associated Bluesky post.
