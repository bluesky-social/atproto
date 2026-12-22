---
'@atproto/lex-space': patch
---

Add `Spaces`, which opens and creates spaces (`openSpace()`, `createSpace()`, `openReader()`) with options set once, for an app or a service: `safeFetch`, `fetch`, DID resolution, and the client attestation and notification registration providers. The spaces it opens share one DID resolver.
