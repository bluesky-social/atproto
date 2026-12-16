---
'@atproto/bsky': minor
---

The mod service gets takedowns and 3p blocks only with its labeler key (`iss` `did:plc:x#atproto_labeler`), on the endpoints Ozone calls. Standard auth rejects the mod service's labeler key, and treats the mod service signing with its account key as a user.

`standardOrModService` and `standardOrModServiceOptional` use the verified issuer to select credentials after a single service JWT parse.
