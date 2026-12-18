---
'@atproto/bsky': patch
---

Validate Atmosphere timeline (`app.bsky.unspecced.getAtmosphereTimelineV2`) subjects with the same display checks as post embeds, including webpage associations for Standard.site documents and publications and the external record domain allowlist for galleries and livestreams. Activity whose subject fails is omitted.
