---
'@atproto/bsky': patch
'@atproto/bsync': patch
'@atproto/dev-env': patch
'@atproto/ozone': patch
'@atproto/pds': patch
---

Speed up the integration tests: run each test worker against a postgres database of its own, add a `postsSeed` to `@atproto/dev-env` and seed each test with only what it reads, and stop syncing ozone team member profiles on every `processAll()`
