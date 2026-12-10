---
'@atproto/bsky': patch
---

`app.bsky.embed.getEmbedExternalView` returns an empty result when the canonical record is unavailable to the viewer (blocked, taken down, or otherwise moderated), matching the Atmosphere record-view endpoints, and omits the legacy `view` for a document whose publication is unavailable.
