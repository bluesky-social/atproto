---
"@atproto/bsky": patch
"@atproto/dev-env": patch
"@atproto/ozone": patch
---

Store the labels of every labeler the local dataplane indexed, from each one's `com.atproto.label.subscribeLabels`, so that Ozone's labels reach the AppView in dev-env.
