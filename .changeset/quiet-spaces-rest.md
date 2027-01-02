---
'@atproto-labs/xrpc-utils': patch
---

Allow optional whitespace around the ";" in Accept-Encoding entries, as permitted by RFC 9110. Entries such as `gzip; q=0.5` were rejected as invalid, and `gzip ;q=0.5` was ignored.
