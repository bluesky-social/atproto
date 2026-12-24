---
'@atproto/oauth-provider-api': minor
'@atproto/oauth-provider': minor
'@atproto/oauth-provider-ui': patch
'@atproto/pds': patch
---

Add an unauthenticated `POST /@atproto/oauth-provider/~api/confirm-email` endpoint that redeems the emailed confirmation token without a session, and a matching `/account/confirm-email` page in the account UI. This lets the confirmation email link point at the PDS's own account manager, so self-hosted servers work without a third-party app.
