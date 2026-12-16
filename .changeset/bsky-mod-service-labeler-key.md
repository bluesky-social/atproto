---
'@atproto/bsky': minor
---

`com.atproto.admin.getSubjectStatus` and `com.atproto.admin.updateSubjectStatus` accept the mod service only with its labeler key (`iss` `did:plc:x#atproto_labeler`), not with its account key (`iss` without a fragment).
