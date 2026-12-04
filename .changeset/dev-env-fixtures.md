---
'@atproto/dev-env': patch
---

Add `@atproto/dev-env/fixtures`, vitest fixture functions for test networks and seeds, and `TestNetwork.migrate()` to set up the template database they copy. Also add `assetPath()`, `postsSeed` and `IntrospectServer[Symbol.asyncDispose]`. `SeedClient.uploadFile()` now uses the file name as the image alt text, and the `start` and `dev` scripts no longer start postgres and redis themselves.
