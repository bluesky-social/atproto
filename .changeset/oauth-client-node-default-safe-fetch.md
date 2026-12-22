---
'@atproto/oauth-client-node': minor
---

**Breaking:** the default `safeFetch` of `NodeOAuthClient` only protects against SSRF (it refuses `http:` and private addresses): it follows redirects, allows custom ports, and bounds neither the size nor the duration of responses. It sends requests through its own undici dispatcher, so a global dispatcher or proxy (`setGlobalDispatcher()`, `EnvHttpProxyAgent`) no longer applies to them, unless the app passes its own `safeFetch`. With `allowHttp`, the default `safeFetch` has no SSRF protection either, so that local services (e.g. a PDS on `http://localhost`) can be reached during development.
