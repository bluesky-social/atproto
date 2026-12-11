---
'@atproto/jwk': patch
---

Fix `Key` and `Keyset` getters that were meant to be cached but were recomputed on every access, and no longer add enumerable `"get …"` properties to their instances.
