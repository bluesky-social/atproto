---
'@atproto/bsky': patch
'@atproto/bsync': patch
'@atproto/dev-env': patch
'@atproto/ozone': patch
'@atproto/pds': patch
---

Add `@atproto/dev-env/fixtures`, vitest fixture functions for networks and seeds, and `TestNetwork.migrate()`. With the database fixtures of `@atproto/dev-infra/fixtures`, they give each integration test file a network on a copy of a database migrated once per worker, and every integration test's setup moves into fixtures. The dev-env `start` and `dev` scripts no longer start postgres and redis themselves: `make run-dev-env` and the root `pnpm dev` do.
