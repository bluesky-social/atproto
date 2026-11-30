---
'@atproto/syntax': patch
---

`AtUri` and `ATP_URI_REGEX` accept every character valid in a DID in a URI's authority, so `did:web` URIs whose host contains an underscore, or a dotted host with a percent-encoded port (e.g. `did:web:example.com%3A8080`), parse instead of throwing.
