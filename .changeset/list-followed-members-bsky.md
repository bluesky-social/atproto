---
'@atproto/bsky': patch
---

Return `viewer.followedMembers` on the list from `app.bsky.graph.getList`, counted by the new `GetListFollowedMemberCount` data plane RPC. Members who opted out of a reference list are not counted unless the viewer owns it.
