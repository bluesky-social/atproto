---
"@atproto/bsky": minor
---

Convert `internal.bsky.actor.getProfiles` and `internal.bsky.feed.getPosts` to POST with `moderationOptions` instead of top-level moderation flags. Keep the temporary V2 endpoints available while Chat moves back to the original NSIDs.
