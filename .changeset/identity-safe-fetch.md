---
'@atproto/identity': minor
---

**Breaking:** `fetch` is used for the hosts the operator trusts (`did:plc`, defaulting to `globalThis.fetch`) and as the inner fetch of the default `safeFetch`; `did:web` and handle resolution use the new `safeFetch` option, which defaults to an SSRF-protected fetch. A safe fetch must be passed as `safeFetch`: passed as `fetch`, it is wrapped by the default `safeFetch`, and `did:web` and handle resolution fail. To opt out of SSRF protection (e.g. against localhost), pass `safeFetch: globalThis.fetch`. `IdResolver`, `DidResolver`, `DidWebResolver` and `HandleResolver` are `AsyncDisposable`, closing the safe fetch they create.
