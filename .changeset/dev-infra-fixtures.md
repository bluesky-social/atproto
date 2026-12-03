---
'@atproto/bsky': patch
'@atproto/dev-env': patch
'@atproto/ozone': patch
---

Add `TestNetwork.migrate()` to `@atproto/dev-env`, used by the new `@atproto/dev-infra/fixtures` to give each integration test file a network on a copy of a database migrated once per worker. The dev-env `start` and `dev` scripts no longer start postgres and redis themselves: `make run-dev-env` and the root `pnpm dev` do.
