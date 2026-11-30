---
'@atproto/repo': patch
---

`CidSet` and `BlockMap` keep the CID instances that were added, and iterating them yields those instances instead of re-parsing each CID from a string.
