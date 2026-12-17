---
'@atproto/pds': patch
'@atproto/aws': patch
'@atproto/repo': minor
'@atproto/dev-env': patch
---

**A PDS with an S3 blob store now needs `s3:ListBucket` on its bucket**, to list a deleted account's objects. Without it, account deletions still succeed, but the PDS removes none of their data, and a deleted DID can't be created on it again, until the permission is granted. Each attempt logs an error that names the permission.

Make account deletion durable. Deleting an account hides its actor store with an atomic rename, sequences its tombstone, then deletes its rows, each step idempotent so that a failed deletion is finished by retrying it. A sweep then removes the hidden store and the account's blobs, retrying until it succeeds, and a DID can't be re-created while its store is hidden. `com.atproto.admin.deleteAccount` no longer sequences a tombstone for a DID with nothing to delete, and deletes a store without an account only once it has gone unchanged for 10 minutes, since a more recent one may belong to an account being created. Opening a SQLite database no longer creates it unless the caller passes `create: true`, as first boot and actor store creation do. Opening an actor store that has no schema fails with `Actor store is unreadable`, logs its DID and counts it in `actor_store.unreadable`: its account must be deleted, or its store restored. `BlobStore` implementations must now provide `deleteAll()`, which deletes every blob of an account without needing their CIDs; `S3BlobStore` implements it by listing the account's objects.
