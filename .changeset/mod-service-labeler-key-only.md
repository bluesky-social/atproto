---
'@atproto/bsky': patch
---

`com.atproto.admin.getSubjectStatus` and `com.atproto.admin.updateSubjectStatus` accept only the mod service's `#atproto_labeler` service JWTs, not ones from its bare DID signed with its account key.
