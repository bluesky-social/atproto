---
'@atproto/bsky': patch
---

Validate Standard.site documents and publications on the Atmosphere timeline (`app.bsky.unspecced.getAtmosphereTimelineV2`) against their webpages, as post embeds already are. Activity whose document or publication webpage declares other records is omitted.
