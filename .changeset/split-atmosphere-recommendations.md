---
'@atproto/bsky': patch
---

Split Atmosphere recommendations into the mixed `app.bsky.unspecced.getAtmosphereRecommendedActivity` (articles and galleries only, no `kind` parameter) and the per-kind `app.bsky.unspecced.getAtmosphereRecommendations`. Both return the feedback feed URI and service DID for the recommendation source.
