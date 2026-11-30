---
'@atproto/repo': patch
---

`BlockMap` is generic over its CID type, and `getMany()` accepts any iterable of CIDs. Add `BlockMap#addBlocks()` and `addEntries()`, which add `CarBlock`s and `[cid, bytes]` entries, `BlockMap.from()`, which builds a map from a sync or async iterable of `CarBlock`s, and the `BlockMapEntry` type.
