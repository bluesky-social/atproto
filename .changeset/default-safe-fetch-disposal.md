---
'@atproto-labs/handle-resolver-node': patch
'@atproto/lex-installer': patch
'@atproto/oauth-client-node': patch
'@atproto/oauth-provider': patch
---

`createHandleResolverNode()`, `NodeOAuthClient`, `OAuthProvider` and `LexInstaller` create an SSRF-protected `safeFetch` when none is given, and dispose of it with `Symbol.asyncDispose` (`OAuthProvider` with `destroy()` too, and `LexInstaller` through its `LexiconResolver`). The other options of `OAuthProvider` (e.g. `allowHttp`) don't relax the safe fetch it creates.
