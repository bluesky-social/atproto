---
'@atproto/oauth-client': minor
---

A malformed stored session, which used to surface as a `TypeError` from `OAuthClient.restore()` or an `OAuthSession`, is now deleted from the session store and reported as a `TokenInvalidError`. Accordingly, `isExpectedSessionError()` no longer matches `TypeError`s, which is also how `fetch` reports a network failure.
