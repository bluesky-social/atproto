---
'@atproto/oauth-types': minor
---

Allow the `in` operator to discriminate the variants of `OAuthAuthorizationRequestQuery`

The variants of `oauthAuthorizationRequestQuerySchema` remain mutually exclusive on input: a query carrying a `request_uri` is parsed as a reference to a pushed authorization request (ignoring any other authorization request parameter), one carrying a `request` as a request object, and queries carrying both are rejected. The parsed variants however no longer declare each other's parameters (as `undefined`), and no longer carry them when the input explicitly set them to `undefined`.

**Breaking change**: `request_uri` and `request` can no longer be read from an `OAuthAuthorizationRequestQuery` before narrowing it. Use `'request_uri' in query` (or `'request' in query`) instead of `query.request_uri != null`.
