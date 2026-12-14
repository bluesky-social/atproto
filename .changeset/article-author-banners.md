---
'@atproto/bsky': patch
---

Article and publication views return their associated profiles as `profileViewDetailed`, including banners, built from basic profile hydration. Fields that need further lookups, such as counts, are omitted.
