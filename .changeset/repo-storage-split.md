---
'@atproto/repo': patch
---

Split `RepoStorage` into `ReadableRepoStorage` and `WritableRepoStorage`, which it now extends. `ReadableBlockstore` implements `ReadableRepoStorage`, and `applyCommit()` is declared as returning a `Promise<void>`.
