---
"@atproto/oauth-provider": patch
---

Allow clock skew when verifying `client_assertion` JWTs by setting a 30-second `clockTolerance` on `private_key_jwt` authentication.