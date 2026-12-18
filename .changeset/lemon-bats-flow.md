---
"@atproto/bsky": patch
"@atproto/dev-env": patch
"@atproto/ozone": patch
---

Apply Ozone's takedowns in dev-env by polling its moderation events from the local dataplane, as the production dataplane does, instead of having Ozone push them to the AppView.
