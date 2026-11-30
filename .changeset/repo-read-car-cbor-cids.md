---
'@atproto/repo': minor
---

**Breaking**: Reading a CAR rejects any root or block CID that is not a CIDv1 DAG-CBOR SHA-256 CID. `readCar()` and `readCarWithRoot()` type the blocks they return as a `BlockMap<CborCid>` and the roots as `CborCid` (a `readonly CborCid[]` for `readCar()`).
