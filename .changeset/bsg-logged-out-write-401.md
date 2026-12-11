---
'@atproto/bsky': patch
---

A logged-out user calling a method that needs a login through BSG gets 401 `AuthMissing`, as without BSG, instead of 403 `InsufficientScope`.
