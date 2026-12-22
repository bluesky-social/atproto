---
'@atproto/oauth-client': minor
---

**Breaking:** remove the protected `OAuthClient.createSession()` method. Subclasses can no longer call or override it.
