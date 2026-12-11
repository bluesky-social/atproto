---
"@atproto-labs/fetch-node": patch
---

Test that `createSafeFetch` rejects redirects to `http:`, to non-unicast IP addresses, and to hostnames that resolve to non-unicast addresses when following redirects.
