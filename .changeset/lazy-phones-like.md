---
"@atproto/xrpc": minor
"@atproto/api": minor
"@atproto/lex-password-session": minor
"@atproto/oauth-client": minor
---

Breaking (types): `fetchHandler` only accepts a path (`` `/${string}` ``), not an absolute URL. This applies to the `FetchHandler` and `FetchHandlerObject` types (and so `SessionManager` and `Agent#fetchHandler`), and to `CredentialSession#fetchHandler`, `PasswordSession#fetchHandler` and `OAuthSession#fetchHandler`. Credentials added by a session are meant for its service only: use `fetch()` for requests to other origins.
