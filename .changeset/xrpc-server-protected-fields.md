---
"@atproto/xrpc-server": minor
---

Make the internals of `Server` protected and read-only: `routes`, `lex`, `options`, `subscriptions`, `globalRateLimiter` and `sharedRateLimiters`. `router` stays public, and is read-only too. `options` no longer holds the `catchall` option. Add lexicons with `addLexicon()`, `addLexicons()` or the constructor, which now accepts any iterable of lexicon documents, including a `Lexicons` instance.
