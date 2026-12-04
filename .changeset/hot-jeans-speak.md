---
'@atproto/oauth-provider': minor
---

Allow authorization requests passed by value on the authorization endpoint, through the new `metadata.require_pushed_authorization_requests` option

PAR remains required by default. Since some clients rely on it, setting `metadata.require_pushed_authorization_requests` to `false` makes `/oauth/authorize` accept authorization requests passed as plain parameters or as a request object (`request=`) again, as it did before [#5798](https://github.com/bluesky-social/atproto/pull/5798), and the server metadata advertise `require_pushed_authorization_requests: false`. When rate limits are configured, these requests are rate limited by the new `authorization-request` policy, keyed on the client ID and the IP address (`clientIpKey`, 50 requests per 5 minutes by default).

`OAuthProvider.authorize()` accepts any `OAuthAuthorizationRequestQuery` again, refusing those passed by value with an `invalid_request` error when PAR is required (RFC 9126 §4).

**Breaking change**: `RateLimitPolicyName` and `RateLimitContext` gain a member (`'authorization-request'` and `RateLimitAuthorizationContext`, whose `kind` is `'authorization'`), which code handling them exhaustively must account for.
