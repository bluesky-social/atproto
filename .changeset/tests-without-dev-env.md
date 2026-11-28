---
'@atproto/api': patch
'@atproto/bsky': patch
'@atproto/bsync': patch
'@atproto/lex-space': patch
'@atproto/lexicon-resolver': patch
'@atproto/ozone': patch
'@atproto/pds': patch
---

Restructure tests: colocate unit tests with the code they test, and run `@atproto/api`, `@atproto/lexicon-resolver` and `@atproto/lex-space` tests against in-process stubs instead of `@atproto/dev-env`
