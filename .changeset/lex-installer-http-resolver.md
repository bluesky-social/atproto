---
'@atproto/lex-installer': minor
---

**Breaking:** take separate `fetch` and `safeFetch` options. The `http` resolvers of a lexicon manifest send their requests with `safeFetch`: `HttpResolver` takes `{ fetch, safeFetch }` options instead of a fetch function.
