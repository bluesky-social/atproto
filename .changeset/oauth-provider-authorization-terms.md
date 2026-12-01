---
'@atproto/oauth-provider': patch
'@atproto/oauth-provider-api': patch
'@atproto/oauth-provider-ui': patch
---

Add the optional `getAuthorizationTerms` hook, which lists terms (e.g. a terms of service and a privacy policy) an account must agree to before authorizing a request. The consent screen loads them through the new `/consent-terms` endpoint and shows a checkbox for each, keeping "Authorize" disabled until all are ticked. `/consent` takes the ids of the accepted terms in `acceptedTerms`, and `onAuthorized` receives those of the listed terms the user ticked as `acceptedTerms`. Acceptance is not enforced: a consent missing some terms still goes through, and a failing hook is logged and asks for nothing. Without the hook, nothing changes.
