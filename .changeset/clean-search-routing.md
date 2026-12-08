---
"@atproto/bsky": patch
---

Route AppView search endpoints through the current Search RPCs. `BSKY_SEARCH_URL` now expects a Search Connect endpoint; when unset, AppView uses the dataplane, with no request-time fallback between them. Remove the Search V2 gate, override header, and `BSKY_SEARCH_ENDPOINT` alias.
