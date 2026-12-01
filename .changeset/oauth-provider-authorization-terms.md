---
'@atproto/oauth-provider': patch
'@atproto/oauth-provider-api': patch
'@atproto/oauth-provider-ui': patch
---

Add the optional `getAuthorizationTerms` hook, which lists terms (e.g. a terms of service and a privacy policy) an account must agree to before authorizing a request. The consent screen loads them through the new `/consent-terms` endpoint and shows a checkbox for each, keeping "Authorize" disabled until all are ticked. `/consent` takes the ids of the accepted terms in `acceptedTerms` and, if any is missing, answers with an error for the consent screen while keeping the request usable. `onAuthorized` receives the accepted terms as `acceptedTerms`. Without the hook, nothing changes.
