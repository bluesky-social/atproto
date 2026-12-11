---
"@atproto/api": patch
"@atproto/lex-password-session": patch
"@atproto/oauth-client": patch
---

Do not send credentials when `fetchHandler` is called with an absolute URL whose origin differs from the service's, and ignore authentication failures from responses served by another origin (after a redirect).
