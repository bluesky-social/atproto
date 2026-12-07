---
'@atproto/tap': patch
---

Parse Tap events without the nesting, container length and object key length limits implied by strict mode, so that events wrapping records at those limits are not rejected.
