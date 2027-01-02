---
'@atproto/identity': minor
'@atproto/oauth-client-node': minor
'@atproto/oauth-provider': minor
'@atproto/lex-installer': minor
'@atproto-labs/handle-resolver-node': minor
---

A `fetch` option that the default safe fetch wraps must pass on the `dispatcher` of its `RequestInit`, as `globalThis.fetch` does: the default safe fetch refuses the response to a request that did not go through its dispatcher. A stub or a spy on `globalThis.fetch` installed before the resolver or client is built makes its `did:web`, handle and OAuth requests fail with `TypeError('fetch failed')`. This applies to `DidResolver`, `HandleResolver` and `IdResolver` (`@atproto/identity`), `NodeOAuthClient` (`@atproto/oauth-client-node`), `OAuthProvider` (`@atproto/oauth-provider`), the lexicon resolvers of `@atproto/lex-installer` and `AtprotoHandleResolverNode` (`@atproto-labs/handle-resolver-node`).
