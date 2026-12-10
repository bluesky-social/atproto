---
'@atproto/bsky': patch
---

`app.bsky.embed.getEmbedExternalView` treats records unavailable to the viewer (blocked, taken down, or otherwise moderated) as missing in every output, including validation errors. A blocked canonical record or publication now returns the same response as a missing one.
