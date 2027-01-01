---
"@atproto/oauth-provider": patch
---

Don't mark the CSRF cookie Secure when the issuer is served over plain http, so Safari can sign in on http://localhost.
