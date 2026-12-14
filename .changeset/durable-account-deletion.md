---
'@atproto/pds': minor
'@atproto/aws': patch
'@atproto/repo': minor
'@atproto/dev-env': patch
---

Make account deletion durable. Deleting an account hides its actor store with an atomic rename, sequences its tombstone, then deletes its rows, each step idempotent so that a failed deletion is finished by retrying it. A sweep then removes the hidden store and the account's blobs, retrying until it succeeds, and a DID can't be re-created while its store is hidden. `com.atproto.admin.deleteAccount` no longer sequences a tombstone for a DID with nothing to delete, and removes an actor store that an earlier failed deletion left without an account. Opening a SQLite database no longer creates it unless the caller passes `fileMustExist: false`, as first boot and actor store creation do. `BlobStore` implementations must now provide `deleteAll()`, which deletes every blob of an account without needing their CIDs; `S3BlobStore` implements it by listing the account's objects, so the PDS now needs `s3:ListBucket` on its bucket.
