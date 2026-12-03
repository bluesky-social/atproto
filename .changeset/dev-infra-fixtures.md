---
'@atproto/bsky': patch
'@atproto/bsync': patch
'@atproto/dev-env': patch
'@atproto/ozone': patch
'@atproto/pds': patch
---

Add `TestNetwork.migrate()` to `@atproto/dev-env`, used by the new `@atproto/dev-infra/fixtures` to give each integration test file a network on a copy of a database migrated once per worker, and move every integration test's setup into those fixtures. The dev-env `start` and `dev` scripts no longer start postgres and redis themselves: `make run-dev-env` and the root `pnpm dev` do.
