---
'@atproto/aws': patch
---

`S3BlobStore#putTemp()` accepts any `Iterable` or `AsyncIterable` of `Uint8Array` chunks, and `putPermanent()` any `AsyncIterable`, besides a `Uint8Array`. The stream being uploaded, including a `Readable` passed in by the caller, is now destroyed once the upload settles, so a failed or timed-out upload no longer leaves it open.
