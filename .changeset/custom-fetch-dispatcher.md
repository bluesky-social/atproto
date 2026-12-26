---
'@atproto/identity': minor
'@atproto/oauth-client-node': minor
'@atproto-labs/handle-resolver-node': minor
---

A `fetch` option that the default safe fetch wraps must pass on the `dispatcher` of its `RequestInit`, as `globalThis.fetch` does: the default safe fetch refuses the response to a request that did not go through its dispatcher. A stub or a spy on `globalThis.fetch` installed before the resolver or client is built makes its `did:web`, handle and OAuth requests fail with `TypeError('fetch failed')`. This applies to `DidResolver`, `HandleResolver` and `IdResolver` (`@atproto/identity`), `NodeOAuthClient` (`@atproto/oauth-client-node`) and `AtprotoHandleResolverNode` (`@atproto-labs/handle-resolver-node`).

`NodeOAuthClient`'s default safe fetch stops a request after 5 minutes.
