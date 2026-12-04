---
'@atproto/oauth-provider': patch
---

Validate the `client_id` and `redirect_uri` of authorization requests before their other parameters, and report their errors without redirecting the user (RFC 6749 §4.1.2.1), so that errors are only ever redirected to a registered `redirect_uri`
