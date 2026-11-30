---
'@atproto/sync': patch
---

`parseAccount()`, and so `Firehose`, now drops an account event whose `status` is an empty string, as it already did for any other unknown status, instead of emitting it with an empty `status`.
