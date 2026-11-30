---
'@atproto/repo': minor
---

**Breaking**: `readCarStream()` resolves to a `CarReader`, which exposes `roots` and `blocks` and is itself an async iterable of blocks. It must be disposed of with `await using` (or the deprecated `destroy()`) instead of calling `blocks.dump()`. The `CarBlockIterable` type, `readCarReader()` and `verifyIncomingCarBlocks()` are removed.
